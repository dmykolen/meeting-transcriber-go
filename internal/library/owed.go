package library

import (
	"log/slog"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func (l *Library) repay(summaries chan<- transcript) {
	l.mu.Lock()
	idle, policy := len(l.summarising) == 0, l.policy
	l.mu.Unlock()
	if !idle || policy == store.Never || !l.AI().Ready() {
		return
	}
	id, err := l.db.Due(time.Now())
	if err != nil || id == 0 {
		if err != nil {
			slog.Warn("could not look for summaries to write again", "err", err)
		}
		return
	}
	turns, err := l.heard(id)
	if err != nil {
		slog.Warn("could not read a transcript to summarise", "id", id, "err", err)
		return
	}
	l.mu.Lock()
	l.summarising = append(l.summarising, id)
	l.mu.Unlock()
	summaries <- transcript{id, turns, true}
}

func (l *Library) Missing() ([]store.Recording, error) {
	l.mu.Lock()
	policy := l.policy
	l.mu.Unlock()
	if policy == store.Never || !l.AI().Ready() {
		return nil, nil
	}
	return l.db.Missing(policy == store.Always)
}

func (l *Library) WriteMissing() error {
	l.mu.Lock()
	policy := l.policy
	l.mu.Unlock()
	if err := l.db.AskMissing(policy == store.Always, time.Now()); err != nil {
		return err
	}
	l.Wake()
	return nil
}
