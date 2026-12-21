package library

import (
	"context"
	"errors"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/media"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func half(t *testing.T, db *store.DB, dir, title string, at time.Time, seconds float64, turns []store.Turn, voices map[string][]float32) store.Recording {
	t.Helper()
	name := title + ".wav"
	silence(t, dir, name, 2)
	r, err := db.Add(store.Recording{Kind: store.Meeting, Title: title, Audio: name, Started: at})
	if err != nil {
		t.Fatal(err)
	}
	for _, err := range []error{
		db.SaveTranscript(r.ID, "uk", seconds, turns),
		db.Index(r.ID, store.Cut(r.ID, turns), nil),
		db.SaveVoices(r.ID, voices, nil),
		db.SaveSummary(r.ID, &store.Summary{Title: title, Overview: "про " + title, Chapters: []store.Chapter{{Start: 5, Title: title}}}),
		db.Progress(r.ID, store.Done, 1),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	return r
}

func TestTwoHalvesJoinOnlyWhenAskedAndComeApartAsTheyWere(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{})
	day := time.Now().Add(-3 * time.Hour).Truncate(time.Second)
	me, guest, other := []float32{1, 0, 0}, []float32{0, 1, 0}, []float32{0, 0, 1}
	a := half(t, db, dir, "Початок", day, 3600, []store.Turn{{Start: 0, End: 40, Speaker: "Олена", Text: "вітаю"}, {Start: 3500, End: 3590, Speaker: "SPEAKER_01", Text: "отже далі"}},
		map[string][]float32{"Олена": me, "SPEAKER_01": guest})
	b := half(t, db, dir, "Кінець", day.Add(time.Hour), 600, []store.Turn{{Start: 0, End: 30, Speaker: "SPEAKER_00", Text: "далі так"}, {Start: 40, End: 80, Speaker: "SPEAKER_01", Text: "хто це"}, {Start: 90, End: 95, Speaker: "Олена", Text: "до зустрічі"}},
		map[string][]float32{"SPEAKER_00": guest, "SPEAKER_01": other, "Олена": me})
	if err := db.Remember("Олена", me, store.Source{Recording: b.ID, Speaker: "Олена", Confirmed: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.PutNote(store.Sticky{Recording: b.ID, Text: "не забути", Colour: "lime", At: 50}); err != nil {
		t.Fatal(err)
	}
	g, err := db.NewGroup("P")
	if err != nil {
		t.Fatal(err)
	}
	kept := &store.Kept{Work: []store.Item{}, Decisions: []store.Item{}, Questions: []store.Item{}}
	for _, id := range []int64{a.ID, b.ID} {
		if err := db.Assign(id, g.ID); err != nil {
			t.Fatal(err)
		}
		kept.Apply([]store.Word{{Do: "add", Kind: "work", Text: "справа"}}, "", id, day)
	}
	if err := db.Keep(g.ID, kept); err != nil {
		t.Fatal(err)
	}

	pairs, err := db.Pairs()
	if err != nil || len(pairs) != 1 || pairs[0].First != a.ID || pairs[0].Second != b.ID {
		t.Fatalf("pairs %+v, %v", pairs, err)
	}
	if all, _ := db.Recent(10); len(all) != 2 {
		t.Fatalf("%d recordings before anybody answered", len(all))
	}

	id, err := lib.Join(a.ID, b.ID)
	if err != nil {
		t.Fatal(err)
	}
	all, _ := db.Recent(10)
	if len(all) != 1 || all[0].ID != id || all[0].Duration != 4200 || all[0].Parts != 2 || all[0].Group != g.ID {
		t.Fatalf("after joining: %+v", all)
	}
	turns, _ := db.Turns(id)
	var said []string
	for _, x := range turns {
		said = append(said, x.Speaker+":"+x.Text)
	}
	if want := []string{"Олена:вітаю", "SPEAKER_01:отже далі", "SPEAKER_01:далі так", "SPEAKER_02:хто це", "Олена:до зустрічі"}; !slices.Equal(said, want) || turns[3].Start != 3640 {
		t.Fatalf("transcript %q at %v", said, turns)
	}
	if hits, err := db.Search("зустрічі", 5); err != nil || len(hits) != 1 || hits[0].Recording != id || hits[0].Start != 3690 {
		t.Fatalf("search found %+v, %v", hits, err)
	}
	if s := all[0].Summary; !strings.Contains(s.Overview, "про Початок") || !strings.Contains(s.Overview, "про Кінець") || s.Chapters[1].Start != 3605 {
		t.Fatalf("stitched summary %+v", s)
	}
	if length := media.Length(filepath.Join(dir, all[0].Audio)); math.Abs(length-4) > 0.01 {
		t.Fatalf("joined sound is %.2f s, want 4", length)
	}
	if people, _ := db.People(); len(people) != 1 || people[0].Samples != 1 || people[0].Sources[0].Recording != id {
		t.Fatalf("the confirmed voice was lost: %+v", people)
	}
	if notes, _ := db.Notes(id, 0); len(notes) != 1 || notes[0].At != 3650 {
		t.Fatalf("notes %+v", notes)
	}
	doc, _ := db.Held(g.ID)
	if !slices.Equal(doc.Seen, []int64{id}) || len(doc.Work) != 2 || doc.Work[1].From != id {
		t.Fatalf("project document %+v", doc)
	}
	if bin, _ := db.Bin(); len(bin) != 0 {
		t.Fatalf("the parts show in the bin: %+v", bin)
	}

	if first, err := lib.Unjoin(id, true); err != nil || first != a.ID {
		t.Fatal(first, err)
	}
	if all, _ := db.Recent(10); len(all) != 2 || all[0].ID != b.ID || all[1].ID != a.ID || all[0].Title != "Кінець" {
		t.Fatalf("after parting: %+v", all)
	}
	if notes, _ := db.Notes(b.ID, 0); len(notes) != 1 || notes[0].At != 50 {
		t.Fatalf("the note did not go back: %+v", notes)
	}
	if people, _ := db.People(); people[0].Sources[0].Recording != b.ID {
		t.Fatalf("the voice did not go back: %+v", people[0].Sources)
	}
	if doc, _ := db.Held(g.ID); !slices.Equal(doc.Seen, []int64{a.ID, b.ID}) {
		t.Fatalf("project document reads %v", doc.Seen)
	}
	if _, err := os.Stat(filepath.Join(dir, all[0].Audio)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the joined sound stayed on disk")
	}
	if pairs, _ := db.Pairs(); len(pairs) != 0 {
		t.Fatal("parted by hand, yet offered again")
	}
}

func TestEmptyingTheBinTakesTheHiddenPartsToo(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{})
	day := time.Now().Add(-3 * time.Hour)
	a := half(t, db, dir, "a", day, 3600, []store.Turn{{End: 4, Text: "x"}}, nil)
	b := half(t, db, dir, "b", day.Add(time.Hour), 60, []store.Turn{{End: 4, Text: "y"}}, nil)
	id, err := lib.Join(a.ID, b.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := lib.Delete(id); err != nil {
		t.Fatal(err)
	}
	if n, err := lib.Empty(0); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Fatalf("sound left behind: %v", left)
	}
	if _, err := db.Get(a.ID); err == nil {
		t.Fatal("a part outlived the meeting it was joined into")
	}
}

func TestAFailedSummaryIsWrittenLaterAndOldOnesWhenAsked(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{})
	lib.Policy(store.Meetings)
	failing := true
	ai := fake(t, lib, func(task, _ string) string {
		if failing {
			return ""
		}
		return `{"title":"Готово","overview":"о","chapters":[],"topics":[],"decisions":[],"action_items":[],"open_questions":[]}`
	})
	r, err := db.Add(store.Recording{Kind: store.Meeting, Title: "m.wav", Audio: "m.wav", Started: time.Now()})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SaveTranscript(r.ID, "uk", 60, []store.Turn{{End: 5, Speaker: "SPEAKER_00", Text: "так"}}); err != nil {
		t.Fatal(err)
	}
	if err := db.Progress(r.ID, store.Summarising, 0.9); err != nil {
		t.Fatal(err)
	}
	if err := db.Resume(); err != nil {
		t.Fatal(err)
	}
	if id, _ := db.Due(time.Now()); id != r.ID {
		t.Fatal("a summary cut short by quitting is not picked up")
	}
	if err := lib.Summarise(context.Background(), r.ID); err != nil {
		t.Fatal(err)
	}
	if id, _ := db.Due(time.Now()); id != 0 {
		t.Fatal("asked again at once")
	}
	if id, _ := db.Due(time.Now().Add(11 * time.Minute)); id != r.ID {
		t.Fatal("not asked again in ten minutes")
	}
	missing, err := lib.Missing()
	if err != nil || len(missing) != 1 {
		t.Fatal(missing, err)
	}
	failing = false
	if err := lib.WriteMissing(); err != nil {
		t.Fatal(err)
	}
	lib.Use(nil)
	run(t, lib)
	eventually(t, "the missing summary was never written", func() bool { return get(t, db, r.ID).Title == "Готово" })
	eventually(t, "still counted as missing", func() bool { left, _ := lib.Missing(); return len(left) == 0 })
	if n := len(ai.inputs("meeting_summary")); n < 2 {
		t.Fatalf("asked %d times", n)
	}
	_ = dir
}
