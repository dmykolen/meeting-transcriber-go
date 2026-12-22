package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Group is a user-managed folder for recordings.
type Group struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Count  int    `json:"count"`
	Colour string `json:"colour"` // empty means derived from the name
	Pinned bool   `json:"pinned"`
}

// Groups lists groups with pinned ones first (in pin order), then busiest first.
func (d *DB) Groups() ([]Group, error) {
	rows, err := d.sql.Query(`
		SELECT g.id, g.name, g.colour, g.pinned > 0, (
			SELECT COUNT(*) FROM recordings r
			WHERE r.folder = g.id AND r.deleted IS NULL
		) AS held
		FROM groups g ORDER BY (g.pinned > 0) DESC, g.pinned ASC, held DESC, g.name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Group{}
	for rows.Next() {
		var g Group
		if err := rows.Scan(&g.ID, &g.Name, &g.Colour, &g.Pinned, &g.Count); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// Loose is how many recordings are unfiled.
func (d *DB) Loose() (int, error) {
	var n int
	err := d.sql.QueryRow(
		`SELECT COUNT(*) FROM recordings WHERE folder IS NULL AND deleted IS NULL`).Scan(&n)
	return n, err
}

// NewGroup creates a group or returns the existing one with that name.
func (d *DB) NewGroup(name string) (Group, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Group{}, errors.New("a group needs a name")
	}
	if _, err := d.sql.Exec(
		`INSERT INTO groups (name) VALUES (?) ON CONFLICT(name) DO NOTHING`, name); err != nil {
		return Group{}, err
	}
	var g Group
	g.Name = name
	err := d.sql.QueryRow(`SELECT id FROM groups WHERE name = ?`, name).Scan(&g.ID)
	return g, err
}

// Paint sets or clears a group's explicit colour.
func (d *DB) Paint(id int64, colour string) error {
	_, err := d.sql.Exec(`UPDATE groups SET colour = ? WHERE id = ?`, strings.TrimSpace(colour), id)
	return err
}

// PinGroup pins a group to the front of the dock (keeping pin order) or unpins it.
func (d *DB) PinGroup(id int64, pinned bool) error {
	if !pinned {
		_, err := d.sql.Exec(`UPDATE groups SET pinned = 0 WHERE id = ?`, id)
		return err
	}
	_, err := d.sql.Exec(`
		UPDATE groups SET pinned = CASE
			WHEN pinned > 0 THEN pinned
			ELSE (SELECT COALESCE(MAX(pinned), 0) + 1 FROM groups)
		END WHERE id = ?`, id)
	return err
}

// RenameGroup changes a group's name.
func (d *DB) RenameGroup(id int64, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return errors.New("a project needs a name")
	}
	_, err := d.sql.Exec(`UPDATE groups SET name = ? WHERE id = ?`, name, id)
	return err
}

// Assign files a recording under a group, or under none when group is zero.
func (d *DB) Assign(recording, group int64) error {
	_, err := d.sql.Exec(`UPDATE recordings SET folder = NULLIF(?, 0), filed = 'hand', guess = NULL, score = 0 WHERE id = ?`,
		group, recording)
	return err
}

type Filing = struct {
	ID        int64     `json:"id"`
	At        time.Time `json:"at"`
	Recording int64     `json:"recording"`
	Kind      Kind      `json:"kind"`
	Title     string    `json:"title"`
	Project   int64     `json:"project"`
	Score     float64   `json:"score"`
	How       string    `json:"how"`
	Why       string    `json:"why"`
	Filed     string    `json:"filed"`
	Now       int64     `json:"now"`
}

func (d *DB) Filings(limit int) ([]Filing, error) {
	rows, err := d.sql.Query(`SELECT f.id, f.at, f.recording, r.kind, r.title, f.project, f.score, f.how, f.why, r.filed, COALESCE(r.folder, 0)
		FROM filings f JOIN recordings r ON r.id = f.recording WHERE r.deleted IS NULL ORDER BY f.id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Filing{}
	for rows.Next() {
		var f Filing
		var at int64
		if err := rows.Scan(&f.ID, &at, &f.Recording, &f.Kind, &f.Title, &f.Project, &f.Score, &f.How, &f.Why, &f.Filed, &f.Now); err != nil {
			return nil, err
		}
		f.At = time.Unix(at, 0)
		out = append(out, f)
	}
	return out, rows.Err()
}

func (d *DB) Place(recording, group int64, score float64, how, why string) (bool, error) {
	tx, err := d.sql.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE recordings SET folder = IIF(? = 'auto', ?, NULL), filed = ?, guess = NULLIF(?, 0), score = ?
		WHERE id = ? AND folder IS NULL AND filed = ''`, how, group, how, group, score, recording)
	if err != nil {
		return false, err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return false, err
	}
	if _, err := tx.Exec(`INSERT INTO filings (at, recording, project, score, how, why) VALUES (?, ?, ?, ?, ?, ?)`,
		time.Now().Unix(), recording, group, score, how, why); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

func (d *DB) Unsorted() ([]int64, error) {
	rows, err := d.sql.Query(`SELECT id FROM recordings WHERE deleted IS NULL AND folder IS NULL AND filed = ''
		AND summary IS NOT NULL AND summary <> '' ORDER BY started DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (d *DB) Heard(skip int64) (map[int64]map[string]int, error) {
	rows, err := d.sql.Query(`SELECT r.folder, t.speaker, COUNT(DISTINCT r.id) FROM recordings r JOIN turns t ON t.recording = r.id
		WHERE r.folder IS NOT NULL AND r.deleted IS NULL AND r.filed <> 'auto' AND r.id <> ? AND t.speaker <> ''
		AND t.speaker NOT LIKE 'SPEAKER%' GROUP BY r.folder, t.speaker`, skip)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]map[string]int{}
	for rows.Next() {
		var group int64
		var who string
		var n int
		if err := rows.Scan(&group, &who, &n); err != nil {
			return nil, err
		}
		if out[group] == nil {
			out[group] = map[string]int{}
		}
		out[group][who] = n
	}
	return out, rows.Err()
}

// DropGroup removes a group while keeping its recordings.
func (d *DB) DropGroup(id int64) error {
	tx, err := d.sql.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE recordings SET folder = NULL, filed = IIF(filed = 'auto', '', 'hand') WHERE folder = ?`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE recordings SET guess = NULL, score = 0, filed = '' WHERE guess = ? AND folder IS NULL`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM groups WHERE id = ?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

// Bin lists recordings that were deleted but not yet purged.
func (d *DB) Bin() ([]Recording, error) {
	return d.list(`WHERE r.deleted IS NOT NULL AND r.joined IS NULL`, -1)
}

// Bury moves a recording to the bin.
func (d *DB) Bury(id int64) error {
	_, err := d.sql.Exec(`UPDATE recordings SET deleted = ? WHERE id = ?`, time.Now().Unix(), id)
	return err
}

// Restore takes a recording back out of the bin.
func (d *DB) Restore(id int64) error {
	_, err := d.sql.Exec(`UPDATE recordings SET deleted = NULL WHERE id = ?`, id)
	return err
}

// Buried lists bin entries older than the given age.
func (d *DB) Buried(olderThan time.Duration) ([]Recording, error) {
	cutoff := time.Now().Add(-olderThan).Unix()
	rows, err := d.sql.Query(
		`SELECT id, audio FROM recordings WHERE deleted IS NOT NULL AND joined IS NULL AND deleted <= ?`, cutoff)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Recording
	for rows.Next() {
		var r Recording
		var audio sql.NullString
		if err := rows.Scan(&r.ID, &audio); err != nil {
			return nil, err
		}
		r.Audio = audio.String
		out = append(out, r)
	}
	return out, rows.Err()
}

// Skipped records that the listener threw a recording away.
func (d *DB) Skipped(seconds float64, why string) error {
	_, err := d.sql.Exec(`INSERT INTO discarded (at, seconds, why) VALUES (?, ?, ?)`,
		time.Now().Unix(), seconds, why)
	return err
}

// Saved reports how much listening work was discarded since a moment.
func (d *DB) Saved(since time.Time) (count int, seconds float64) {
	_ = d.sql.QueryRow(
		`SELECT COUNT(*), COALESCE(SUM(seconds), 0) FROM discarded WHERE at >= ?`,
		since.Unix()).Scan(&count, &seconds)
	return count, seconds
}

// Mark is the lightweight recording shape the timeline draws.
type Mark struct {
	ID       int64     `json:"id"`
	Kind     Kind      `json:"kind"`
	Started  time.Time `json:"started"`
	Duration float64   `json:"duration"`
	Folder   int64     `json:"folder"`
}

// Span lists the meetings between two moments, oldest first.
func (d *DB) Span(from, to time.Time) ([]Mark, error) {
	rows, err := d.sql.Query(`
		SELECT id, kind, started, duration, COALESCE(folder, 0)
		FROM recordings
		WHERE deleted IS NULL AND kind = ? AND started >= ? AND started <= ?
		ORDER BY started`, Meeting, from.Unix(), to.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Mark{}
	for rows.Next() {
		var m Mark
		var started int64
		if err := rows.Scan(&m.ID, &m.Kind, &started, &m.Duration, &m.Folder); err != nil {
			return nil, err
		}
		m.Started = time.Unix(started, 0)
		out = append(out, m)
	}
	return out, rows.Err()
}
