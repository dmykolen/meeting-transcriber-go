package service

import (
	"cmp"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func (m *Meetings) Pairs() ([]store.Pair, error) { return m.db.Pairs() }

func (m *Meetings) Apart(second int64) error { return m.db.Apart(second) }

func (m *Meetings) Join(first, second int64) (int64, error) { return m.lib.Join(first, second) }

func (m *Meetings) Unjoin(id int64, settled bool) (int64, error) { return m.lib.Unjoin(id, settled) }

func (m *Meetings) Missing() (count, asked int, hours float64, problem string, err error) {
	found, err := m.lib.Missing()
	if err != nil {
		return 0, 0, 0, "", err
	}
	for _, r := range found {
		hours += r.Duration / 3600
	}
	asked, err = m.db.Asked(time.Now())
	return len(found), asked, hours, m.lib.AI().Problem(), err
}

func (m *Meetings) MissingPrice() (UsageRow, error) {
	found, err := m.lib.Missing()
	if err != nil {
		return UsageRow{}, err
	}
	m.mu.Lock()
	provider, model := m.config.AI.Provider, m.config.OpenAIModel
	writes := ""
	if provider == "copilot" {
		writes = cmp.Or(m.config.AI.AutoModel, m.config.AI.CopilotModel)
	}
	m.mu.Unlock()
	one, _, err := m.db.Typical(provider, writes, time.Now().AddDate(0, 0, -90), "meeting_summary")
	cost, priced := insights.Cost(provider, model, one.Input, one.Output)
	n := float64(len(found))
	return UsageRow{Spent: store.Spent{Provider: provider, Credits: one.Credits * n, Seconds: one.Took.Seconds() * n},
		Cost: cost * n, Priced: priced}, err
}

func (m *Meetings) WriteMissing() error { return m.lib.WriteMissing() }
