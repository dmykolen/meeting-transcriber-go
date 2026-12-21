package store

import "time"

var pauses = []time.Duration{10 * time.Minute, time.Hour, 6 * time.Hour, 24 * time.Hour, 24 * time.Hour, 24 * time.Hour, 24 * time.Hour}

const missing = `r.deleted IS NULL AND r.status = 'done' AND COALESCE(r.summary, '') = '' AND (r.kind = 'meeting' OR ?)
	AND EXISTS (SELECT 1 FROM turns t WHERE t.recording = r.id)`

func (d *DB) Owe(id int64, now time.Time) error {
	var tried int
	if err := d.sql.QueryRow(`SELECT owed FROM recordings WHERE id = ?`, id).Scan(&tried); err != nil {
		return err
	}
	var at int64
	if tried < len(pauses) {
		at = now.Add(pauses[tried]).Unix()
	}
	_, err := d.sql.Exec(`UPDATE recordings SET owed = owed + 1, owed_at = ? WHERE id = ?`, at, id)
	return err
}

func (d *DB) Due(now time.Time) (int64, error) {
	found, err := d.list(`WHERE r.deleted IS NULL AND r.status = 'done' AND r.owed_at > 0 AND r.owed_at <= ?`, -1, now.Unix())
	if err != nil || len(found) == 0 {
		return 0, err
	}
	return found[0].ID, nil
}

func (d *DB) Missing(notes bool) ([]Recording, error) {
	return d.list(`WHERE `+missing, -1, notes)
}

func (d *DB) Asked(now time.Time) (n int, err error) {
	err = d.sql.QueryRow(`SELECT COUNT(*) FROM recordings WHERE deleted IS NULL AND status = 'done' AND owed_at > 0 AND owed_at <= ?`,
		now.Unix()).Scan(&n)
	return n, err
}

func (d *DB) AskMissing(notes bool, now time.Time) error {
	_, err := d.sql.Exec(`UPDATE recordings AS r SET owed = 0, owed_at = ? WHERE `+missing, now.Unix(), notes)
	return err
}

func (d *DB) Resume() error {
	_, err := d.sql.Exec(`UPDATE recordings SET status = 'done', progress = 1, owed_at = ?
		WHERE status = 'summarising' AND EXISTS (SELECT 1 FROM turns t WHERE t.recording = recordings.id)`, time.Now().Unix())
	return err
}
