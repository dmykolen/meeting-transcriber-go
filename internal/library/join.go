package library

import (
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/media"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func (l *Library) Join(first, second int64) (int64, error) {
	a, err := l.db.Get(first)
	if err != nil {
		return 0, err
	}
	b, err := l.db.Get(second)
	if err != nil {
		return 0, err
	}
	if a.Status != store.Done || b.Status != store.Done {
		return 0, errors.New("Одна із зустрічей ще обробляється")
	}
	j := store.Join{First: a, Second: b, Labels: map[string]string{}, Guesses: map[string]float64{}}
	if j.Voices, err = l.db.Voices(first); err != nil {
		return 0, err
	}
	later, err := l.db.Voices(second)
	if err != nil {
		return 0, err
	}
	maps.Copy(j.Guesses, a.Guesses)
	taken := append(slices.Clone(a.Speakers), b.Speakers...)
	for _, label := range b.Speakers {
		to := label
		if strings.HasPrefix(label, "SPEAKER_") {
			best := store.Rejoin
			to = ""
			for _, known := range a.Speakers {
				if score := store.Cosine(j.Voices[known], later[label]); score >= best {
					to, best = known, score
				}
			}
			for n := 0; to == ""; n++ {
				if name := fmt.Sprintf("SPEAKER_%02d", n); !slices.Contains(taken, name) {
					to, taken = name, append(taken, name)
				}
			}
			j.Labels[label] = to
		}
		if _, have := j.Voices[to]; !have && later[label] != nil {
			j.Voices[to] = later[label]
		}
		if score, guessed := b.Guesses[label]; guessed && !slices.Contains(a.Speakers, label) {
			j.Guesses[label] = score
		}
	}
	j.Summary = store.Stitch(a.Summary, b.Summary, a.Duration)
	j.Rewrite = j.Summary == nil || !slices.ContainsFunc(j.Summary.ActionItems, func(x store.Action) bool { return x.Done })

	if a.Audio != "" && b.Audio != "" {
		name := strings.TrimSuffix(a.Audio, filepath.Ext(a.Audio)) + fmt.Sprintf(" + %d.wav", second)
		if err := media.Join(filepath.Join(l.dir, name), filepath.Join(l.dir, a.Audio), filepath.Join(l.dir, b.Audio)); err != nil {
			slog.Warn("the joined meeting has no sound of its own", "first", first, "second", second, "err", err)
		} else {
			j.Audio = name
		}
	}
	id, err := l.db.Join(j)
	if err != nil {
		if j.Audio != "" {
			_ = os.Remove(filepath.Join(l.dir, j.Audio))
		}
		return 0, err
	}
	for _, group := range slices.Compact([]int64{a.Group, b.Group}) {
		if group != 0 {
			if err := l.rename(group, id, a, b); err != nil {
				slog.Warn("the project document kept the parts of a joined meeting", "group", group, "id", id, "err", err)
			}
		}
	}
	slog.Info("two recordings joined", "first", first, "second", second, "as", id, "sound", j.Audio != "")
	l.Wake()
	return id, nil
}

func (l *Library) rename(group, id int64, a, b *store.Recording) error {
	defer l.lock(group)()
	kept, err := l.db.Held(group)
	if err != nil || kept == nil {
		return err
	}
	if a.Group == b.Group && slices.Contains(kept.Seen, a.ID) && slices.Contains(kept.Seen, b.ID) {
		kept.Swap(a.ID, id)
		kept.Swap(b.ID, id)
		first := slices.Index(kept.Seen, id)
		kept.Seen = append(kept.Seen[:first+1], slices.DeleteFunc(kept.Seen[first+1:], func(x int64) bool { return x == id })...)
	} else if time.Since(a.Started) > week && a.Group == group {
		kept.Swap(a.ID, id)
	} else {
		kept.Drop(a.ID)
		kept.Drop(b.ID)
	}
	return l.db.Keep(group, kept)
}

func (l *Library) Unjoin(id int64, settled bool) (int64, error) {
	r, err := l.db.Get(id)
	if err != nil {
		return 0, err
	}
	if r.Status != store.Done {
		return 0, errors.New("Одна із зустрічей ще обробляється")
	}
	parts, err := l.db.Parts(id)
	if err != nil {
		return 0, err
	}
	if err := l.db.Unjoin(id, parts, settled); err != nil {
		return 0, err
	}
	l.scrap(r.Audio)
	if r.Group != 0 {
		if err := l.part(*r, parts); err != nil {
			slog.Warn("the project document still names the joined meeting", "group", r.Group, "id", id, "err", err)
		}
	}
	slog.Info("a joined recording is two again", "id", id, "first", parts[0].ID, "second", parts[1].ID)
	return parts[0].ID, nil
}

func (l *Library) part(r store.Recording, parts []store.Recording) error {
	defer l.lock(r.Group)()
	kept, err := l.db.Held(r.Group)
	if err != nil || kept == nil || !slices.Contains(kept.Seen, r.ID) {
		return err
	}
	if parts[0].Group == r.Group {
		kept.Swap(r.ID, parts[0].ID)
		if parts[1].Group == r.Group {
			kept.Seen = append(kept.Seen, parts[1].ID)
		}
	} else {
		kept.Drop(r.ID)
	}
	return l.db.Keep(r.Group, kept)
}

func (l *Library) purge(r store.Recording) error {
	parts, err := l.db.Parts(r.ID)
	if err != nil {
		return err
	}
	for _, p := range parts {
		if err := l.purge(p); err != nil {
			return err
		}
	}
	if _, err := l.db.Delete(r.ID); err != nil {
		return err
	}
	l.scrap(r.Audio)
	return nil
}

func (l *Library) scrap(audio string) {
	if audio != "" {
		_ = os.Remove(filepath.Join(l.dir, audio))
		_ = os.Remove(filepath.Join(filepath.Dir(l.dir), "cache", audio))
	}
}
