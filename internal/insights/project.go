package insights

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
)

// Portrait is the cumulative understanding of a project as the prompts exchange it.
type Portrait struct {
	About    string   `json:"about"`
	Built    []string `json:"built"`
	Building []string `json:"building"`
	Reworked []string `json:"reworked"`
}

// AdvanceResult is the full structured update produced from one meeting.
type AdvanceResult struct {
	Status   string   `json:"status"`
	About    string   `json:"about"`
	Built    []string `json:"built"`
	Building []string `json:"building"`
	Reworked []string `json:"reworked"`
	Step     string   `json:"step"`
	Changes  []Change `json:"changes"`
}

// Advance applies one meeting summary to a project's living document.
func (c *Client) Advance(ctx context.Context, project, held, meeting string) (*AdvanceResult, error) {
	if !c.Ready() {
		return nil, ErrNoKey
	}
	var out AdvanceResult
	body := fmt.Sprintf(
		"PROJECT: %s\n\nTHE PICTURE AS IT STANDS:\n%s\n\nTHE MEETING THAT JUST HAPPENED:\n%s",
		project, cmp.Or(held, "(empty — this is the first meeting)"), meeting)

	if err := c.Structured(ctx, advancePrompt, body, "project_changes", changes, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// Change is one operation against the document.
type Change struct {
	Do     string `json:"do"`
	Kind   string `json:"kind"`
	ID     int    `json:"id"`
	Text   string `json:"text"`
	Owner  string `json:"owner"`
	Due    string `json:"due"`
	State  string `json:"state"`
	Stream string `json:"stream"`
}

const advancePrompt = `You maintain the living, cumulative picture of one project, meeting by meeting. As each meeting happens, more details come to light and you refine the full picture so that somebody opening the project immediately understands: what the project is, what problem it solves, what components and features it implements, what has already been built, what features are actively being implemented now, and what was redesigned or reworked along the way.

You are given the picture as it stands (the living portrait plus open streams) and the summary of the meeting that just happened (including its detailed chapters).

PART 1 — THE LIVING PORTRAIT (carry forward and refine on every meeting):
- about: one or two concrete paragraphs explaining what this project/product/system IS, its purpose, architecture/components, key workflows, and how its parts fit together. Keep and refine all still-true details learned from earlier meetings; enrich them with new specifics from this meeting. NEVER erase earlier project knowledge just because this meeting focused on one narrow bug or topic. Never write vague status filler ("the team discussed updates", "work is progressing").
- built: concise factual list (at most 12 items) of features, modules, integrations, or milestones that are ALREADY implemented, delivered, or completed. Carry forward still-true completed items; when something from "building" is finished in this meeting, move it into "built". Merge minor sub-steps into clear, meaningful accomplishments.
- building: concise factual list (at most 12 items) of features, capabilities, or technical work currently being implemented or designed, briefly naming what each does. Carry forward still-active work; remove items once moved to "built" or dropped.
- reworked: concise factual list (at most 8 items) of approaches, designs, or features that were reconsidered, redesigned, pivoted, or replaced ("was X -> changed to Y, because Z"). Carry forward important historical shifts so a reader understands why things look the way they do.
- step: one or two concrete sentences saying specifically what THIS meeting added, clarified, shipped, decided, or changed in the project.
- status: one or two plain sentences on the immediate current pulse (what just moved, what is blocked right now).

PART 2 — CHANGES TO TRACKED LINES (streams of work, decisions, open questions):
The tracked lines are organised in streams (a line of work with its own goal, named in one to three words). Reuse an existing stream spelled exactly as listed whenever it fits; split a stream once it holds about 15 open lines. "General" is only for whole-project lines, never the default.

Keep tracked lines STRICTLY lean — ongoing engineering/feature development already lives in "building" and "built" above:
- work: ONLY major, trackable deliverables, external blockers/requests, or significant commitments that still matter weeks later. NEVER add routine sprint/standup updates ("continue working on X"), micro-errands ("ping", "send link", "check logs", "set up a call", "remind"), vague ideas ("think about"), or restatements of discussion.
- decision: something settled that binds later work (architecture, product rules, scope, security). Temporary priorities or weekly plans are not decisions.
- question: an unresolved question the project truly still needs to answer. Not rhetorical remarks or questions answered in the same meeting.

Rules for "changes", in order of importance:
1. Check existing lines first and refer to their id: "restate" when mentioned again, "update" when wording, owner or deadline genuinely changed. Never create duplicate lines for the same thing.
2. Actively close finished or superseded open work and questions: whenever this meeting shows a feature/task was completed, shipped, abandoned, or replaced by a new approach, emit "close" with state "done" or "dropped", or "answer" with the answer in text.
3. "add" ONLY what is genuinely missing and worth tracking long-term. Most meetings add 0 to 2 lines; an empty changes list is often the best answer.
4. "overturn" only a decision this meeting explicitly reverses, with the replacement in text. Never delete the old one.
5. Owners: a real name as given. Leave owner empty when only a label such as SPEAKER_05 is given.

Write in the language the meeting was held in. State concrete facts from the meeting — name real features, systems, modules and choices. Never invent details that were not said, and never write opinions about people.`

func object(properties map[string]any) map[string]any {
	required := make([]string, 0, len(properties))
	for name := range properties {
		required = append(required, name)
	}
	slices.Sort(required)
	return map[string]any{
		"type":                 "object",
		"properties":           properties,
		"required":             required,
		"additionalProperties": false,
	}
}

// changes is the structured-output schema the model must fill.
var changes = object(map[string]any{
	"status":   text("One or two sentences on the immediate current pulse"),
	"about":    text("One or two concrete paragraphs on what the project is, what it implements, and how its parts fit together (carrying forward still-true details)"),
	"built":    array(text("Concrete feature, module, or milestone already implemented or completed (max 12)")),
	"building": array(text("Concrete feature or capability currently being implemented or designed (max 12)")),
	"reworked": array(text("Approach or feature that was redesigned, pivoted, or replaced: was X -> changed to Y (max 8)")),
	"step":     text("One or two concrete sentences on what this specific meeting added, shipped, decided, or changed"),
	"changes": array(object(map[string]any{
		"do":     choice("What this meeting does to the line", "add", "update", "restate", "close", "answer", "overturn"),
		"kind":   choice("Which kind of line", "work", "decision", "question"),
		"id":     number("The id being changed; 0 when adding"),
		"text":   text("The line, the answer, or the replacing decision; empty when only restating"),
		"owner":  text("Who owns it, or empty"),
		"due":    text("The deadline as said, or empty"),
		"state":  text("done or dropped when closing; otherwise empty"),
		"stream": text("The stream the line belongs to; needed when adding"),
	})),
})

// choice is a string the model must pick from a list. A small local model that
// is free to write any verb writes the wrong one, and the line is lost.
func choice(description string, values ...string) map[string]any {
	return map[string]any{"type": "string", "description": description, "enum": values}
}

// Tidying is a model's pass over a whole project document.
type Tidying struct {
	Merges []struct {
		Keep int    `json:"keep"`
		Drop []int  `json:"drop"`
		Text string `json:"text"`
	} `json:"merges"`
	Retire []struct {
		ID    int    `json:"id"`
		State string `json:"state"`
		Why   string `json:"why"`
	} `json:"retire"`
	Moves []struct {
		ID     int    `json:"id"`
		Stream string `json:"stream"`
	} `json:"moves"`
	Streams []struct {
		From string `json:"from"`
		To   string `json:"to"`
	} `json:"streams"`
}

const tidyPrompt = `You are tidying one project's living document so its open list stays sharp, small, and useful rather than piling up hundreds of stale tasks. You are given the project's current portrait (what is already built, in progress, and reworked) plus every open line with its id, kind (work, decision or question), stream, state, how many meetings mentioned it, and the number of the meeting that last touched it (out of %d so far).

Answer with:
- merges: lines that say the same or nearly the same thing. Keep the clearest id, list the others in "drop". Give replacement text only when none of them says it well.
- retire: open work or questions that should no longer clutter the active list:
  * anything already accomplished according to "built" or a later line (state "done");
  * anything superseded by "reworked" or a newer direction (state "dropped");
  * small errands, routine sync tasks, or one-off tactical chores that have not been mentioned for 12 or more meetings and clearly belong to an earlier phase (state "dropped").
  Keep genuinely enduring unresolved milestones or recurring blockers. Never retire a decision.
- moves: lines that sit in the wrong stream. Split any stream with more than about fifteen open lines into narrower streams, and empty "General" the same way.
- streams: streams that are the same line of work under two names; "from" is renamed to "to".

Answer with nothing for a part when nothing needs doing.`

var tidying = object(map[string]any{
	"merges":  array(object(map[string]any{"keep": number("id to keep"), "drop": array(number("id merged into it")), "text": text("replacement text or empty")})),
	"retire":  array(object(map[string]any{"id": number("id"), "state": text("done or dropped"), "why": text("a few words")})),
	"moves":   array(object(map[string]any{"id": number("id"), "stream": text("the stream it belongs to")})),
	"streams": array(object(map[string]any{"from": text("stream renamed"), "to": text("name it becomes")})),
})

// Tidy asks for a pass over the whole document, every line as Held renders it
// with its state and how lately it was touched.
func (c *Client) Tidy(ctx context.Context, lines string, meetings int) (*Tidying, error) {
	if !c.Ready() {
		return nil, ErrNoKey
	}
	var out Tidying
	if err := c.Structured(ctx, fmt.Sprintf(tidyPrompt, meetings), lines, "project_tidy", tidying, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// Brief is the project as one reads it in a minute.
type Brief struct {
	Headline string `json:"headline"`
	Streams  []struct {
		Name  string `json:"name"`
		State string `json:"state"`
		Lines []int  `json:"lines"`
	} `json:"streams"`
	Decisions []int `json:"decisions"`
	Attention []struct {
		ID  int    `json:"id"`
		Why string `json:"why"`
	} `json:"attention"`
}

const briefPrompt = `You are given a project's living document: its cumulative portrait (what the project is, what is built, in progress, and reworked) plus its streams with open lines and standing decisions. Write the crisp picture someone needs to understand the current work in one minute.

- headline: concrete summary of what the project is and where it stands right now, in two or three plain sentences grounded in the portrait. Never write generic fluff.
- streams: for each stream with open work, one or two specific sentences on what that stream builds and where it stands, then the ids of the open lines that matter most (at most four).
- decisions: the ids of the standing decisions that most shape the work (at most eight).
- attention: the ids of open lines that are genuinely blocked, overdue or at risk, with the reason in a few words (at most six).

Use only what the document says. Write in the language of the document.`

var briefing = object(map[string]any{
	"headline": text("Two or three concrete sentences"),
	"streams": array(object(map[string]any{
		"name": text("stream"), "state": text("one or two specific sentences"), "lines": array(number("ids of the open lines that matter")),
	})),
	"decisions": array(number("ids")),
	"attention": array(object(map[string]any{"id": number("id"), "why": text("a few words")})),
})

// Brief writes the picture from the document as Held renders it.
func (c *Client) Brief(ctx context.Context, held string) (*Brief, error) {
	if !c.Ready() {
		return nil, ErrNoKey
	}
	var out Brief
	if err := c.Structured(ctx, briefPrompt, held, "project_brief", briefing, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// Line is one line of the project document as the prompts show it.
type Line struct {
	ID     int
	Kind   string // work, decision or question
	Stream string
	Text   string
	Owner  string
	Due    string
	State  string
	Times  int
	Last   int // the number of the meeting that last touched it; 0 when not shown
}

// Held renders the document the way the model reads it: the cumulative portrait
// plus the open lines by stream. Finished lines are only counted, so the prompt
// stays bounded to the project's present rather than its whole raw history.
func Held(status string, portrait *Portrait, lines []Line) string {
	open := func(l Line) bool { return l.State == "open" || l.State == "standing" }
	var names []string
	count := map[string]int{}
	closed := 0
	for _, l := range lines {
		if !open(l) {
			closed++
			continue
		}
		if count[l.Stream] == 0 {
			names = append(names, l.Stream)
		}
		count[l.Stream]++
	}
	hasPortrait := portrait != nil && (portrait.About != "" || len(portrait.Built) > 0 || len(portrait.Building) > 0 || len(portrait.Reworked) > 0)
	if len(names) == 0 && !hasPortrait {
		return ""
	}
	slices.Sort(names)
	var b strings.Builder
	if hasPortrait {
		if portrait.About != "" {
			fmt.Fprintf(&b, "about:\n%s\n", portrait.About)
		}
		if len(portrait.Built) > 0 {
			b.WriteString("\nbuilt:\n")
			for _, s := range portrait.Built {
				fmt.Fprintf(&b, "- %s\n", s)
			}
		}
		if len(portrait.Building) > 0 {
			b.WriteString("\nbuilding:\n")
			for _, s := range portrait.Building {
				fmt.Fprintf(&b, "- %s\n", s)
			}
		}
		if len(portrait.Reworked) > 0 {
			b.WriteString("\nreworked:\n")
			for _, s := range portrait.Reworked {
				fmt.Fprintf(&b, "- %s\n", s)
			}
		}
		if len(names) > 0 || status != "" {
			b.WriteString("\n")
		}
	}
	if len(names) > 0 {
		fmt.Fprintf(&b, "streams: %s\n", strings.Join(names, "; "))
	}
	if status != "" {
		fmt.Fprintf(&b, "status: %s\n", status)
	}
	for _, name := range names {
		fmt.Fprintf(&b, "\nstream %q (%d open):\n", name, count[name])
		for _, l := range lines {
			if l.Stream != name || !open(l) {
				continue
			}
			fmt.Fprintf(&b, "  #%d %s [%s] %s", l.ID, l.Kind, l.State, l.Text)
			if l.Owner != "" {
				fmt.Fprintf(&b, " — %s", l.Owner)
			}
			if l.Due != "" {
				fmt.Fprintf(&b, ", by %s", l.Due)
			}
			if l.Times > 1 {
				fmt.Fprintf(&b, " (mentioned %d times)", l.Times)
			}
			if l.Last > 0 {
				fmt.Fprintf(&b, " (last touched meeting %d)", l.Last)
			}
			b.WriteString("\n")
		}
	}
	if closed > 0 {
		fmt.Fprintf(&b, "\n(%d finished or replaced lines are not shown)\n", closed)
	}
	return b.String()
}

const Light = "gpt-6-luna"

type Pick struct {
	Project    int64
	Confidence float64
	Why        string
}

func (c *Client) Pick(ctx context.Context, projects, recording string) (*Pick, error) {
	if !c.Ready() {
		return nil, ErrNoKey
	}
	var out struct {
		Project    float64 `json:"project"`
		Confidence float64 `json:"confidence"`
		Why        string  `json:"why"`
	}
	if err := c.with(Light).Structured(ctx, fmt.Sprintf(pickPrompt, c.language), projects+"\n\n"+recording,
		"project_filing", picking, &out); err != nil {
		return nil, err
	}
	return &Pick{Project: int64(out.Project), Confidence: min(max(out.Confidence, 0), 100) / 100, Why: out.Why}, nil
}

const pickPrompt = `You file recordings into their owner's projects. The owner keeps one project per line of work; a recording belongs to a project when its main subject is that project's work.

You are given the projects, each with the recordings the owner has already filed in it (date, title, topics) and the people heard in them, and then one recording that is not filed yet.

Answer:
- project: the id of the project whose work is the main subject of this recording, or 0 when none of them is: the subject is another line of work, a personal matter, or nothing usable.
- confidence: how likely the owner is to file it there, 0 to 100. 90 or more only when the subject is unmistakably that project's work and no other project could claim it. Stay under 70 when two projects could claim it, or when the recording is short and says little. With project 0, how sure you are that no project fits.
- why: up to twelve words in %s naming what decided it, for the owner to read; never mention ids.

Judge by the subject. The people, the topics and the time are clues, not proof: the same people work on several projects. How many recordings a project holds says where the owner's work mostly goes: a project with few is the right answer only for what is plainly its own, and one with nothing filed yet is known only by its name, so put there only what plainly matches that name.`

var picking = object(map[string]any{
	"project":    number("The project id, or 0 for none"),
	"confidence": number("0 to 100"),
	"why":        text("A few words"),
})
