package library

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

const (
	Sure   = 0.8
	Likely = 0.5
	shelf  = 15
)

func (l *Library) Filing(on bool) { l.manual.Store(!on) }

func (l *Library) Files() bool { return !l.manual.Load() }

func (l *Library) Choose(ctx context.Context, id int64) (*insights.Pick, error) {
	r, err := l.db.Get(id)
	if err != nil {
		return nil, err
	}
	groups, err := l.db.Groups()
	if err != nil || len(groups) == 0 || r.Summary == nil {
		return nil, err
	}
	shelves, err := l.shelves(groups, id)
	if err != nil {
		return nil, err
	}
	pick, err := l.AI().Pick(ctx, shelves, l.about(r))
	if err != nil {
		return nil, err
	}
	if !slices.ContainsFunc(groups, func(g store.Group) bool { return g.ID == pick.Project }) {
		pick.Project = 0
	}
	return pick, nil
}

func (l *Library) Place(ctx context.Context, id int64) error {
	r, err := l.db.Get(id)
	if err != nil || r.Group != 0 || r.Filed != "" || r.Summary == nil || !l.Files() || !l.AI().Ready() {
		return err
	}
	pick, err := l.Choose(ctx, id)
	if err != nil || pick == nil {
		return err
	}
	how := "none"
	switch {
	case pick.Project != 0 && pick.Confidence >= Sure:
		how = "auto"
	case pick.Project != 0 && pick.Confidence >= Likely:
		how = "guess"
	default:
		pick.Project = 0
	}
	placed, err := l.db.Place(id, pick.Project, pick.Confidence, how, pick.Why)
	slog.Info("project picked", "id", id, "group", pick.Project, "confidence", pick.Confidence, "as", how,
		"placed", placed, "why", pick.Why)
	return err
}

func (l *Library) Sort(ctx context.Context, ids []int64, progress func(done int)) error {
	for i, id := range ids {
		if err := l.Place(ctx, id); err != nil {
			return fmt.Errorf("запис %d: %w", id, err)
		}
		progress(i + 1)
	}
	return nil
}

func (l *Library) Forget(id, group int64) error {
	defer l.lock(group)()
	kept, err := l.db.Held(group)
	if err != nil || kept == nil || !slices.Contains(kept.Seen, id) {
		return err
	}
	slog.Info("a meeting left the project document", "group", group, "meeting", id, "lines", kept.Drop(id))
	return l.db.Keep(group, kept)
}

func (l *Library) shelves(groups []store.Group, skip int64) (string, error) {
	all, err := l.db.Recent(-1)
	if err != nil {
		return "", err
	}
	heard, err := l.db.Heard(skip)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	b.WriteString("PROJECTS\n")
	for _, g := range slices.SortedFunc(slices.Values(groups), func(a, b store.Group) int { return cmp.Compare(a.ID, b.ID) }) {
		in := slices.DeleteFunc(slices.Clone(all), func(r store.Recording) bool {
			return r.Group != g.ID || r.Filed == "auto" || r.Summary == nil || r.ID == skip
		})
		fmt.Fprintf(&b, "\n#%d %s (%d filed)\n", g.ID, g.Name, len(in))
		for _, r := range in[:min(len(in), shelf)] {
			fmt.Fprintf(&b, "  - %s: %s", r.Started.Format("2006-01-02 Mon 15:04"), r.Title)
			if len(r.Summary.Topics) > 0 {
				fmt.Fprintf(&b, " [%s]", strings.Join(r.Summary.Topics, ", "))
			}
			b.WriteString("\n")
		}
		var names []string
		for who, n := range heard[g.ID] {
			if n >= min(2, len(in)) && l.named(who) {
				names = append(names, who)
			}
		}
		slices.SortFunc(names, func(a, c string) int { return cmp.Or(heard[g.ID][c]-heard[g.ID][a], strings.Compare(a, c)) })
		if len(names) > 0 {
			fmt.Fprintf(&b, "  people heard: %s\n", strings.Join(names, ", "))
		}
	}
	return b.String(), nil
}

func (l *Library) about(r *store.Recording) string {
	var b strings.Builder
	fmt.Fprintf(&b, "THE RECORDING TO FILE (%s, %s, %d min)\ntitle: %s\n", r.Kind, r.Started.Format("Monday 2006-01-02 15:04"),
		int(r.Duration/60), r.Title)
	if people := slices.DeleteFunc(slices.Clone(r.Speakers), func(who string) bool { return !l.named(who) }); len(people) > 0 {
		fmt.Fprintf(&b, "people heard: %s\n", strings.Join(people, ", "))
	}
	if len(r.Summary.Topics) > 0 {
		fmt.Fprintf(&b, "topics: %s\n", strings.Join(r.Summary.Topics, ", "))
	}
	fmt.Fprintf(&b, "overview: %s\n", r.Summary.Overview)
	for _, d := range r.Summary.Decisions[:min(5, len(r.Summary.Decisions))] {
		fmt.Fprintf(&b, "decision: %s\n", d)
	}
	return b.String()
}

func (l *Library) named(who string) bool {
	return who != "" && who != Me && who != l.who() && !strings.HasPrefix(strings.ToUpper(who), "SPEAKER")
}
