package store

import (
	"testing"
	"time"
)

func fresh() *Kept {
	return &Kept{Work: []Item{}, Decisions: []Item{}, Questions: []Item{}}
}

// Repeated mentions must stay one line.
func TestOneCommitmentAcrossThreeMeetingsStaysOneLine(t *testing.T) {
	k := fresh()
	now := time.Now()

	k.Apply([]Word{{Do: "add", Kind: "work", Text: "Узгодити ролі", Owner: "Marta"}}, "перша", 1, now)
	k.Apply([]Word{{Do: "restate", Kind: "work", ID: 1}}, "друга", 2, now)
	k.Apply([]Word{{Do: "update", Kind: "work", ID: 1, Text: "Узгодити ролі з безпекою", Owner: "Serhii"}}, "третя", 3, now)

	if len(k.Work) != 1 {
		t.Fatalf("three mentions became %d lines: %+v", len(k.Work), k.Work)
	}
	w := k.Work[0]
	if w.Times != 3 {
		t.Fatalf("counted %d mentions, not 3", w.Times)
	}
	if w.Owner != "Serhii" || w.Text != "Узгодити ролі з безпекою" {
		t.Fatalf("the latest mention did not win: %+v", w)
	}
	if k.Status != "третя" {
		t.Fatalf("the status is %q; each pass replaces it", k.Status)
	}
	if len(k.Seen) != 3 {
		t.Fatalf("recorded %d meetings as folded in, not 3", len(k.Seen))
	}
}

// User-pinned wording may not be rewritten.
func TestTheModelCannotRewordWhatAPersonEdited(t *testing.T) {
	k := fresh()
	k.Apply([]Word{{Do: "add", Kind: "work", Text: "модельне формулювання"}}, "", 1, time.Now())
	k.Work[0].Pinned = true
	k.Work[0].Text = "як я це називаю"

	k.Apply([]Word{{Do: "update", Kind: "work", ID: 1, Text: "щось інше", Owner: "Хтось"}}, "", 2, time.Now())

	if k.Work[0].Text != "як я це називаю" {
		t.Fatalf("a pinned line was reworded to %q", k.Work[0].Text)
	}
	if k.Work[0].Times != 2 {
		t.Fatal("a pinned line should still count the mention")
	}
	k.Apply([]Word{{Do: "close", Kind: "work", ID: 1, State: "done"}}, "", 3, time.Now())
	if k.Work[0].State != "done" {
		t.Fatal("a pinned line could not be closed")
	}
}

// An overturned decision stays as history rather than being deleted.
func TestAnOverturnedDecisionSurvives(t *testing.T) {
	k := fresh()
	k.Apply([]Word{{Do: "add", Kind: "decision", Text: "Відкрити назовні"}}, "", 1, time.Now())
	k.Apply([]Word{{Do: "overturn", Kind: "decision", ID: 1, Text: "Доступ лишається через VPN"}}, "", 2, time.Now())

	if len(k.Decisions) != 1 {
		t.Fatalf("expected the old decision to remain, got %+v", k.Decisions)
	}
	d := k.Decisions[0]
	if d.State != "overturned" || d.By != "Доступ лишається через VPN" {
		t.Fatalf("the reversal was not recorded: %+v", d)
	}
	if d.Text != "Відкрити назовні" {
		t.Fatal("the original decision was overwritten instead of being kept")
	}
}

// Invented ids are ignored.
func TestAnInventedIdIsIgnored(t *testing.T) {
	k := fresh()
	k.Apply([]Word{{Do: "add", Kind: "work", Text: "справжня"}}, "", 1, time.Now())
	k.Apply([]Word{{Do: "close", Kind: "work", ID: 99, State: "done"}}, "", 2, time.Now())

	if k.Work[0].State != "open" {
		t.Fatal("an id the model made up changed a real line")
	}
	if len(k.Work) != 1 {
		t.Fatal("an invented id created a line")
	}
}

func TestTidyMergesRetiresAndMovesButSparesWhatAPersonPinned(t *testing.T) {
	k := fresh()
	now := time.Now()
	k.Apply([]Word{
		{Do: "add", Kind: "work", Text: "Підготувати схему", Stream: "Архітектура", Owner: "SPEAKER_03"},
		{Do: "add", Kind: "work", Text: "Підготувати архітектурну схему", Stream: "Архітектура"},
		{Do: "add", Kind: "work", Text: "Подзвонити провайдеру"},
		{Do: "add", Kind: "decision", Text: "Лише VPN"},
		{Do: "add", Kind: "decision", Text: "Лише VPN, без публічного доступу"},
	}, "", 1, now)
	if k.Work[0].Owner != "" || k.Work[2].Stream != General {
		t.Fatalf("a speaker label stayed as an owner, or a line has no stream: %+v", k.Work)
	}
	k.Work[1].Pinned = true // wording set by a person
	changed := k.Tidy(Tidying{
		Merges:  []Merge{{Keep: 2, Drop: []int{1}, Text: "нове формулювання"}, {Keep: 4, Drop: []int{5}, Text: "Лише VPN, без публічного доступу"}, {Keep: 99, Drop: []int{3}}},
		Retire:  []Retirement{{ID: 3, State: "dropped"}, {ID: 4, State: "dropped"}},
		Moves:   []Move{{ID: 2, Stream: "  Безпека "}},
		Renames: []Rename{{From: General, To: "Різне"}},
	})
	if len(k.Work) != 2 || k.Work[0].ID != 2 || k.Work[0].Text != "Підготувати архітектурну схему" || k.Work[0].Times != 2 {
		t.Fatalf("the pinned line was kept as it was and took the repeat's count: %+v", k.Work)
	}
	if k.Work[0].Stream != "Безпека" || k.Work[1].State != "dropped" || k.Work[1].Stream != "Різне" {
		t.Fatalf("move, retire or rename did not take: %+v", k.Work)
	}
	if len(k.Decisions) != 1 || k.Decisions[0].State != "standing" || k.Decisions[0].Times != 2 {
		t.Fatalf("a decision was retired or not merged: %+v", k.Decisions)
	}
	if changed == 0 {
		t.Fatal("nothing counted as changed")
	}
	if got := k.Known([]int{2, 2, 77, 4}); len(got) != 2 {
		t.Fatalf("Known = %v", got)
	}
}

func TestApplyCountsWhatItCouldNotUse(t *testing.T) {
	k := fresh()
	ignored := k.Apply([]Word{
		{Do: "add", Kind: "work", Text: "ok"},
		{Do: "Add", Kind: "work", ID: 7, Text: "wrong case and no such id"},
		{Do: "add", Kind: "task", Text: "wrong kind"},
		{Do: "add", Kind: "work", Text: ""},
		{Do: "restate", Kind: "work", ID: 99},
		{Do: "frobnicate", Kind: "work", ID: 1},
	}, "", 1, time.Now())
	if ignored != 5 || len(k.Work) != 1 {
		t.Fatalf("ignored %d, kept %d lines", ignored, len(k.Work))
	}
}

func TestPortraitStepsAndPinnedRetireProtection(t *testing.T) {
	k := fresh()
	now := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	k.Apply([]Word{{Do: "add", Kind: "work", Text: "Закріплене завдання"}}, "", 10, now)
	k.Work[0].Pinned = true
	k.ApplyPortrait(&Portrait{
		About:    "Сервіс обліку замовлень",
		Built:    []string{"Імпорт CSV", "імпорт csv"},
		Building: []string{"Фільтр по клієнтах"},
		Reworked: []string{"REST -> GraphQL"},
	}, "Узгодили імпорт і почали фільтри", 10, now)

	if k.Portrait == nil || len(k.Portrait.Built) != 1 || len(k.Steps) != 1 {
		t.Fatalf("portrait/steps = %+v / %+v", k.Portrait, k.Steps)
	}
	k.ApplyPortrait(&Portrait{}, "Друга зустріч", 11, now.Add(time.Hour))
	if k.Portrait.About != "Сервіс обліку замовлень" || len(k.Steps) != 2 {
		t.Fatalf("empty portrait overwrote state: %+v steps=%+v", k.Portrait, k.Steps)
	}
	if changed := k.Tidy(Tidying{Retire: []Retirement{{ID: 1, State: "dropped", Why: "stale"}}}); changed != 0 || k.Work[0].State != "open" {
		t.Fatalf("pinned item was retired: changed=%d state=%q", changed, k.Work[0].State)
	}
	k.Swap(10, 20)
	if k.Steps[0].Recording != 20 {
		t.Fatalf("Swap did not update step recording: %+v", k.Steps)
	}
	k.Drop(20)
	if len(k.Steps) != 1 || k.Steps[0].Recording != 11 {
		t.Fatalf("Drop did not remove step: %+v", k.Steps)
	}
}

func TestSetItemsStateAndPinGroup(t *testing.T) {
	db, err := Open(t.TempDir() + "/mt.db")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	a, _ := db.NewGroup("Alpha")
	b, _ := db.NewGroup("Beta")
	c, _ := db.NewGroup("Gamma")
	if err := db.PinGroup(c.ID, true); err != nil {
		t.Fatal(err)
	}
	if err := db.PinGroup(a.ID, true); err != nil {
		t.Fatal(err)
	}
	groups, err := db.Groups()
	if err != nil || len(groups) != 3 {
		t.Fatalf("groups=%+v err=%v", groups, err)
	}
	if groups[0].ID != c.ID || !groups[0].Pinned || groups[1].ID != a.ID || !groups[1].Pinned || groups[2].ID != b.ID || groups[2].Pinned {
		t.Fatalf("unexpected pin order: %+v", groups)
	}
	if err := db.PinGroup(c.ID, false); err != nil {
		t.Fatal(err)
	}
	groups, _ = db.Groups()
	if groups[0].ID != a.ID || groups[2].Pinned {
		t.Fatalf("unpin failed: %+v", groups)
	}

	k := fresh()
	k.Apply([]Word{
		{Do: "add", Kind: "work", Text: "Old task 1"},
		{Do: "add", Kind: "work", Text: "Old task 2"},
	}, "", 1, time.Now())
	if err := db.Keep(a.ID, k); err != nil {
		t.Fatal(err)
	}
	if err := db.SetItemsState(a.ID, []int{1}, "bogus"); err == nil {
		t.Fatal("expected invalid state error")
	}
	if err := db.SetItemsState(a.ID, []int{1, 2}, "dropped"); err != nil {
		t.Fatal(err)
	}
	st, err := db.Standing(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, w := range st.Work {
		if w.State != "dropped" || !w.Done {
			t.Fatalf("dropped item should be marked done in Standing: %+v", w)
		}
	}
	if err := db.SetItemsState(a.ID, []int{1}, "open"); err != nil {
		t.Fatal(err)
	}
	st, _ = db.Standing(a.ID)
	if st.Work[0].Done || !st.Work[1].Done {
		t.Fatalf("restore failed: %+v", st.Work)
	}
}

func TestApplyPortraitPreservesListsAndEnforcesCaps(t *testing.T) {
	k := fresh()
	now := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	k.ApplyPortrait(&Portrait{
		About:    "Initial description",
		Built:    []string{"A", "B"},
		Building: []string{"C"},
		Reworked: []string{"X -> Y"},
	}, "Step 1", 1, now)

	k.ApplyPortrait(&Portrait{
		About:    "Refined description",
		Built:    []string{},
		Building: nil,
		Reworked: []string{},
	}, "Step 2", 2, now.Add(time.Hour))

	if k.Portrait.About != "Refined description" {
		t.Fatalf("about=%q", k.Portrait.About)
	}
	if len(k.Portrait.Built) != 2 || k.Portrait.Built[0] != "A" || k.Portrait.Built[1] != "B" {
		t.Fatalf("built wiped: %+v", k.Portrait.Built)
	}
	if len(k.Portrait.Building) != 1 || k.Portrait.Building[0] != "C" {
		t.Fatalf("building wiped: %+v", k.Portrait.Building)
	}
	if len(k.Portrait.Reworked) != 1 || k.Portrait.Reworked[0] != "X -> Y" {
		t.Fatalf("reworked wiped: %+v", k.Portrait.Reworked)
	}

	many := make([]string, 20)
	for i := range many {
		many[i] = string(rune('A'+i)) + " item"
	}
	k.ApplyPortrait(&Portrait{
		Built:    many,
		Building: many,
		Reworked: many,
	}, "", 3, now.Add(2*time.Hour))
	if len(k.Portrait.Built) != 12 || len(k.Portrait.Building) != 12 || len(k.Portrait.Reworked) != 8 {
		t.Fatalf("caps not enforced: built=%d building=%d reworked=%d",
			len(k.Portrait.Built), len(k.Portrait.Building), len(k.Portrait.Reworked))
	}
}
