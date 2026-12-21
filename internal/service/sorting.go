package service

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func (m *Meetings) Sorting() (left, done, total int, problem string) {
	m.sortMu.Lock()
	done, total, problem = m.sorted, m.sorting, m.stopped
	m.sortMu.Unlock()
	if !m.lib.Files() {
		return 0, done, total, problem
	}
	ids, err := m.db.Unsorted()
	if err != nil {
		problem = err.Error()
	}
	return len(ids), done, total, problem
}

func (m *Meetings) Filings() ([]store.Filing, error) { return m.db.Filings(1000) }

func (m *Meetings) TrySort() (store.Recording, UsageRow, int, error) {
	ids, err := m.sortable()
	if err != nil {
		return store.Recording{}, UsageRow{}, 0, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	if err := m.lib.Place(ctx, ids[0]); err != nil {
		return store.Recording{}, UsageRow{}, 0, err
	}
	call, err := m.db.Last("project_filing")
	if err != nil {
		return store.Recording{}, UsageRow{}, 0, err
	}
	r, err := m.db.Get(ids[0])
	if err != nil {
		return store.Recording{}, UsageRow{}, 0, err
	}
	cost, priced := insights.Cost(call.Provider, call.Model, call.Input, call.Output)
	return *r, UsageRow{Spent: store.Spent{Provider: call.Provider, Model: call.Model, Calls: 1, Input: call.Input,
		Output: call.Output, Credits: call.Credits, Seconds: call.Took.Seconds()}, Cost: cost, Priced: priced}, len(ids) - 1, nil
}

func (m *Meetings) SortAll() error {
	ids, err := m.sortable()
	if err != nil {
		return err
	}
	m.sortMu.Lock()
	defer m.sortMu.Unlock()
	if m.sorting > 0 {
		return nil
	}
	m.sorted, m.sorting, m.stopped = 0, len(ids), ""
	slog.Info("sorting recordings into projects", "recordings", len(ids))
	go func() {
		began := time.Now()
		err := m.lib.Sort(context.Background(), ids, func(done int) {
			m.sortMu.Lock()
			m.sorted = done
			m.sortMu.Unlock()
		})
		m.sortMu.Lock()
		done := m.sorted
		m.sorted, m.sorting = 0, 0
		if err != nil {
			m.stopped = err.Error()
		}
		m.sortMu.Unlock()
		slog.Info("recordings sorted into projects", "done", done, "of", len(ids), "took", time.Since(began).Round(time.Second), "err", err)
	}()
	return nil
}

func (m *Meetings) RebuildPrice(group int64) (UsageRow, error) {
	in, err := m.db.In(group, -1)
	if err != nil {
		return UsageRow{}, err
	}
	n := 0
	for _, r := range in {
		if r.Summary != nil {
			n++
		}
	}
	m.mu.Lock()
	provider, model := m.config.AI.Provider, m.config.OpenAIModel
	m.mu.Unlock()
	one, seen, err := m.db.Typical(provider, "", time.Now().AddDate(0, 0, -30), "project_changes", "project_tidy", "project_brief")
	if err != nil || seen == 0 {
		return UsageRow{}, err
	}
	calls := n + n/8 + 1
	cost, priced := insights.Cost(provider, model, one.Input, one.Output)
	return UsageRow{Spent: store.Spent{Provider: provider, Calls: int64(calls), Input: one.Input * int64(calls),
		Output: one.Output * int64(calls), Credits: one.Credits * float64(calls), Seconds: one.Took.Seconds() * float64(calls)},
		Cost: cost * float64(calls), Priced: priced}, nil
}

func (m *Meetings) sortable() ([]int64, error) {
	if !m.lib.Files() {
		return nil, errors.New("Розкладання по проєктах вимкнено в параметрах")
	}
	if !m.lib.AI().Ready() {
		return nil, errors.New("Щоб розкласти записи по проєктах, оберіть AI у параметрах")
	}
	groups, err := m.db.Groups()
	if err != nil {
		return nil, err
	}
	if len(groups) == 0 {
		return nil, errors.New("Проєктів ще немає: створіть перший плиткою «+» у доку внизу")
	}
	ids, err := m.db.Unsorted()
	if err == nil && len(ids) == 0 {
		err = errors.New("Усі записи з підсумками вже розкладено")
	}
	return ids, err
}
