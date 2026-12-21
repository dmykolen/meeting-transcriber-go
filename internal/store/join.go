package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

type Pair = struct {
	First  int64   `json:"first"`
	Second int64   `json:"second"`
	Gap    float64 `json:"gap"`
}

func (d *DB) Pairs() ([]Pair, error) {
	rows, err := d.sql.Query(`SELECT id, next, begins - started - duration FROM (
			SELECT id, started, duration, status, LEAD(id) OVER w AS next, LEAD(started) OVER w AS begins,
			       LEAD(status) OVER w AS after, LEAD(apart) OVER w AS apart
			FROM recordings WHERE deleted IS NULL AND kind = 'meeting' WINDOW w AS (ORDER BY started, id))
		WHERE next IS NOT NULL AND status = 'done' AND after = 'done' AND apart = 0 AND duration >= 3300
		      AND ABS(begins - started - duration) <= 90
		ORDER BY started DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Pair{}
	for rows.Next() {
		var p Pair
		if err := rows.Scan(&p.First, &p.Second, &p.Gap); err != nil {
			return nil, err
		}
		p.Gap = max(p.Gap, 0)
		out = append(out, p)
	}
	return out, rows.Err()
}

func (d *DB) Apart(second int64) error {
	_, err := d.sql.Exec(`UPDATE recordings SET apart = 1 WHERE id = ?`, second)
	return err
}

func (d *DB) Voices(id int64) (map[string][]float32, error) {
	var raw sql.NullString
	if err := d.sql.QueryRow(`SELECT voices FROM recordings WHERE id = ?`, id).Scan(&raw); err != nil {
		return nil, err
	}
	prints := map[string][]float32{}
	if raw.String != "" {
		if err := json.Unmarshal([]byte(raw.String), &prints); err != nil {
			return nil, err
		}
	}
	return prints, nil
}

func (d *DB) Joined() ([]Recording, error) { return d.list(`WHERE r.joined IS NOT NULL`, -1) }

func (d *DB) Parts(id int64) ([]Recording, error) {
	found, err := d.list(`WHERE r.joined = ?`, -1, id)
	for i, j := 0, len(found)-1; i < j; i, j = i+1, j-1 {
		found[i], found[j] = found[j], found[i]
	}
	return found, err
}

type Join struct {
	First, Second *Recording
	Audio         string
	Labels        map[string]string
	Voices        map[string][]float32
	Guesses       map[string]float64
	Summary       *Summary
	Rewrite       bool
}

func (d *DB) Join(j Join) (int64, error) {
	a, b := j.First, j.Second
	filed := a
	if a.Group == 0 && b.Group != 0 {
		filed = b
	}
	voices, err := json.Marshal(j.Voices)
	if err != nil {
		return 0, err
	}
	guesses, err := json.Marshal(j.Guesses)
	if err != nil {
		return 0, err
	}
	var summary any
	if j.Summary != nil {
		raw, err := json.Marshal(j.Summary)
		if err != nil {
			return 0, err
		}
		summary = string(raw)
	}
	var owed int64
	if j.Rewrite {
		owed = time.Now().Unix()
	}
	tx, err := d.sql.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`INSERT INTO recordings (kind, title, audio, started, duration, language, status, progress, summary, titled, note,
			voices, guesses, folder, filed, guess, score, owed_at, apart)
		SELECT kind, title, ?, started, ?, language, 'done', 1, ?, titled, ?, ?, ?, NULLIF(?, 0), ?, NULLIF(?, 0), ?, ?, apart
		FROM recordings WHERE id = ? AND deleted IS NULL`,
		j.Audio, a.Duration+b.Duration, summary, strings.TrimSpace(a.Note+"\n\n"+b.Note), string(voices), string(guesses),
		filed.Group, filed.Filed, filed.Guess, filed.Score, owed, a.ID)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return 0, ErrNotFound
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	at := 0
	for _, part := range []struct {
		id    int64
		shift float64
	}{{a.ID, 0}, {b.ID, a.Duration}} {
		var turns, pieces int
		if err := tx.QueryRow(`SELECT (SELECT COALESCE(MAX(seq) + 1, 0) FROM turns WHERE recording = ?1),
			(SELECT COALESCE(MAX(seq) + 1, 0) FROM passages WHERE recording = ?1)`, id).Scan(&turns, &pieces); err != nil {
			return 0, err
		}
		at = turns
		for _, copy := range []string{
			`INSERT INTO turns (recording, seq, start, finish, speaker, text)
			 SELECT ?1, seq + ?2, start + ?3, finish + ?3, speaker, text FROM turns WHERE recording = ?4`,
			`INSERT INTO passages (recording, seq, start, speaker, text, vector)
			 SELECT ?1, seq + ?5, start + ?3, speaker, text, vector FROM passages WHERE recording = ?4`,
			`UPDATE notes SET recording = ?1, at = at + ?3 WHERE recording = ?4`,
			`UPDATE recordings SET joined = ?1, deleted = strftime('%s', 'now') WHERE id = ?4 AND deleted IS NULL`,
		} {
			if _, err := tx.Exec(copy, id, turns, part.shift, part.id, pieces); err != nil {
				return 0, fmt.Errorf("could not copy a part: %w", err)
			}
		}
	}
	for from, to := range j.Labels {
		for _, table := range []string{"turns", "passages"} {
			since, limit := `seq >= ?`, any(at)
			if table == "passages" {
				since, limit = `start >= ?`, any(a.Duration)
			}
			if _, err := tx.Exec(`UPDATE `+table+` SET speaker = ? WHERE recording = ? AND speaker = ? AND `+since,
				"→"+to, id, from, limit); err != nil {
				return 0, err
			}
		}
	}
	for _, table := range []string{"turns", "passages"} {
		if _, err := tx.Exec(`UPDATE `+table+` SET speaker = substr(speaker, 2) WHERE recording = ? AND speaker LIKE ?`,
			id, "→%"); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec(`INSERT INTO transcript (text, recording, seq, start, speaker)
		SELECT text, recording, seq, start, speaker FROM turns WHERE recording = ?`, id); err != nil {
		return 0, err
	}
	if err := resource(tx, func(s Source) Source {
		if s.Recording == a.ID || s.Recording == b.ID {
			if to := j.Labels[s.Speaker]; s.Recording == b.ID && to != "" {
				s.Speaker = to
			}
			s.Was, s.Recording = s.Recording, id
		}
		return s
	}); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

func (d *DB) Unjoin(id int64, parts []Recording, settled bool) error {
	if len(parts) != 2 {
		return errors.New("Цю зустріч не об’єднували")
	}
	a, b := parts[0], parts[1]
	tx, err := d.sql.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`UPDATE notes SET recording = ?, at = at - ? WHERE recording = ? AND at >= ?`, []any{b.ID, a.Duration, id, a.Duration}},
		{`UPDATE notes SET recording = ? WHERE recording = ?`, []any{a.ID, id}},
		{`UPDATE recordings SET joined = NULL, deleted = NULL WHERE joined = ?`, []any{id}},
		{`UPDATE recordings SET apart = ? WHERE id = ?`, []any{settled, b.ID}},
		{`DELETE FROM transcript WHERE recording = ?`, []any{id}},
	} {
		if _, err := tx.Exec(q.sql, q.args...); err != nil {
			return err
		}
	}
	if err := resource(tx, func(s Source) Source {
		if s.Recording == id {
			s.Recording, s.Was = s.Was, 0
			if s.Recording == 0 {
				s.Recording = a.ID
			}
		}
		return s
	}); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM recordings WHERE id = ?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func resource(tx *sql.Tx, change func(Source) Source) error {
	rows, err := tx.Query(`SELECT name, sources FROM people`)
	if err != nil {
		return err
	}
	changed := map[string]string{}
	for rows.Next() {
		var name, raw string
		if err := rows.Scan(&name, &raw); err != nil {
			rows.Close()
			return err
		}
		var came []Source
		if json.Unmarshal([]byte(raw), &came) != nil {
			continue
		}
		moved := false
		for i, s := range came {
			came[i] = change(s)
			moved = moved || came[i] != s
		}
		if moved {
			after, err := json.Marshal(came)
			if err != nil {
				rows.Close()
				return err
			}
			changed[name] = string(after)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for name, raw := range changed {
		if _, err := tx.Exec(`UPDATE people SET sources = ? WHERE name = ?`, raw, name); err != nil {
			return err
		}
	}
	return nil
}

func Stitch(a, b *Summary, shift float64) *Summary {
	if a == nil && b == nil {
		return nil
	}
	out := Summary{}
	if a != nil {
		out = *a
	}
	if b == nil {
		return &out
	}
	if out.Title == "" {
		out.Title = b.Title
	}
	out.Overview = strings.TrimSpace(out.Overview + "\n\n" + b.Overview)
	out.Chapters = append([]Chapter{}, out.Chapters...)
	for _, c := range b.Chapters {
		c.Start += shift
		out.Chapters = append(out.Chapters, c)
	}
	out.Topics = uniqueTopics(append(append([]string{}, out.Topics...), b.Topics...))
	out.Decisions = append(append([]string{}, out.Decisions...), b.Decisions...)
	out.ActionItems = append(append([]Action{}, out.ActionItems...), b.ActionItems...)
	out.OpenQuestions = append(append([]string{}, out.OpenQuestions...), b.OpenQuestions...)
	return &out
}
