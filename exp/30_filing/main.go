package main

import (
	"bufio"
	"cmp"
	"context"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/home"
	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/library"
	"github.com/dmykolen/meeting-transcriber-go/internal/models"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
	_ "modernc.org/sqlite"
)

var (
	dbPath   = flag.String("db", "", "a COPY of meetings.db")
	provider = flag.String("provider", "copilot", "copilot, local, or openai (OPENAI_API_KEY and OPENAI_BASE_URL from the environment)")
	model    = flag.String("model", "", "the Copilot or OpenAI model (default: the one in the settings)")
	server   = flag.String("server", "", "llama-server, for -provider local")
	chat     = flag.String("chat", "", "a .gguf file, for -provider local")
	out      = flag.String("out", "", "where the answers go, outside the repository")
	ids      = flag.String("ids", "", "comma-separated filed recordings to ask about instead of all")
	unfiled  = flag.Int("unfiled", 0, "also ask about this many unfiled recordings, newest first")
	ask      = flag.Bool("llm", true, "ask the model; false prints only the signals that need none")
)

type rec struct {
	store.Recording
	people []string
	vector []float32
}

type answer struct {
	ID         int64   `json:"id"`
	Truth      int64   `json:"truth"`
	Project    int64   `json:"project"`
	Confidence int     `json:"confidence"`
	Why        string  `json:"why"`
	Credits    float64 `json:"credits"`
	In         int64   `json:"in"`
	Out        int64   `json:"out"`
	Seconds    float64 `json:"seconds"`
}

func main() {
	flag.Parse()
	dir, err := home.Dir()
	check(err)
	cfg, err := home.Load(dir)
	check(err)
	db, err := store.Open(*dbPath)
	check(err)
	raw, err := sql.Open("sqlite", *dbPath)
	check(err)
	groups, err := db.Groups()
	check(err)
	slices.SortFunc(groups, func(a, b store.Group) int { return cmp.Compare(a.ID, b.ID) })
	all, err := db.Recent(100000)
	check(err)
	people := speakers(raw, cfg.Me)
	vectors := summaries(raw)
	var filed, loose []rec
	for _, r := range all {
		if r.Summary == nil {
			continue
		}
		x := rec{r, people[r.ID], vectors[r.ID]}
		if r.Group != 0 {
			filed = append(filed, x)
		} else {
			loose = append(loose, x)
		}
	}
	log.Printf("%d filed and %d unfiled recordings with a summary, %d projects", len(filed), len(loose), len(groups))

	fmt.Printf("## Signals that need no model (%d filed recordings)\n\n", len(filed))
	baselines(groups, filed)

	if !*ask {
		return
	}
	check(os.MkdirAll(*out, 0o755))
	var used insights.Use
	c := insights.New(setup(dir, cfg, func(u insights.Use) { used = u }))
	defer c.Close()
	if !c.Ready() {
		log.Fatal("no model: give -provider copilot, or -provider local with -server and -chat")
	}
	name := "copilot-" + cmp.Or(*model, cfg.AI.CopilotModel)
	switch *provider {
	case "local":
		name = "local-" + filepath.Base(*chat)
	case "openai":
		name = "openai-" + *model
	}
	path := filepath.Join(*out, "answers-"+strings.NewReplacer("/", "-", ".gguf", "").Replace(name)+".jsonl")
	done := load(path)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	check(err)
	defer file.Close()
	lib := library.New(db, nil, c, "")
	lib.Owner(cfg.Me)

	targets := filed
	if *ids != "" {
		want := map[string]bool{}
		for _, id := range strings.Split(*ids, ",") {
			want[strings.TrimSpace(id)] = true
		}
		targets = slices.DeleteFunc(slices.Clone(filed), func(r rec) bool { return !want[fmt.Sprint(r.ID)] })
	}
	targets = append(targets, loose[:min(*unfiled, len(loose))]...)
	for i, r := range targets {
		if _, ok := done[r.ID]; ok {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		got, err := lib.Choose(ctx, r.ID)
		cancel()
		if err != nil {
			log.Printf("%d: %v", r.ID, err)
			continue
		}
		a := answer{ID: r.ID, Truth: r.Group, Project: got.Project, Confidence: int(math.Round(got.Confidence * 100)), Why: got.Why,
			Credits: used.Credits, In: used.Input, Out: used.Output, Seconds: used.Took.Seconds()}
		done[r.ID] = a
		line, _ := json.Marshal(a)
		fmt.Fprintln(file, string(line))
		log.Printf("%d/%d %d: truth %d, answer %d at %d (%.2f credits, %d+%d tokens, %.0fs)",
			i+1, len(targets), r.ID, r.Group, a.Project, a.Confidence, a.Credits, a.In, a.Out, a.Seconds)
	}
	report(groups, filed, loose, done, name)
}

func setup(dir string, cfg home.Config, usage func(insights.Use)) insights.Setup {
	return insights.Setup{Language: cfg.Language, Provider: *provider, Usage: usage,
		CopilotModel: cmp.Or(*model, cfg.AI.CopilotModel), Copilot: models.Path(home.Models(dir), models.Copilot),
		CopilotHome: home.Copilot(dir), Server: *server, Chat: *chat,
		OpenAIKey: os.Getenv("OPENAI_API_KEY"), OpenAIModel: *model}
}

func speakers(raw *sql.DB, me string) map[int64][]string {
	rows, err := raw.Query(`SELECT recording, speaker FROM turns GROUP BY recording, speaker ORDER BY recording, SUM(finish - start) DESC`)
	check(err)
	defer rows.Close()
	out := map[int64][]string{}
	for rows.Next() {
		var id int64
		var who string
		check(rows.Scan(&id, &who))
		if who != "" && who != me && who != "You" && !strings.HasPrefix(strings.ToUpper(who), "SPEAKER") {
			out[id] = append(out[id], who)
		}
	}
	return out
}

func summaries(raw *sql.DB) map[int64][]float32 {
	rows, err := raw.Query(`SELECT key, vector FROM knowledge_vectors WHERE key LIKE 'text-embedding-3-small/512/summary/%/0/0/0/0/%'`)
	check(err)
	defer rows.Close()
	out := map[int64][]float32{}
	for rows.Next() {
		var key string
		var blob []byte
		check(rows.Scan(&key, &blob))
		id, _ := strconv.ParseInt(strings.Split(key, "/")[3], 10, 64)
		v := make([]float32, len(blob)/4)
		for i := range v {
			v[i] = math.Float32frombits(binary.LittleEndian.Uint32(blob[4*i:]))
		}
		out[id] = v
	}
	return out
}

func load(path string) map[int64]answer {
	done := map[int64]answer{}
	f, err := os.Open(path)
	if err != nil {
		return done
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	s.Buffer(make([]byte, 1<<20), 1<<20)
	for s.Scan() {
		var a answer
		if json.Unmarshal(s.Bytes(), &a) == nil {
			done[a.ID] = a
		}
	}
	return done
}

type guess struct{ truth, project int64 }

func baselines(groups []store.Group, filed []rec) {
	count := map[int64]int{}
	for _, r := range filed {
		count[r.Group]++
	}
	biggest := slices.MaxFunc(groups, func(a, b store.Group) int { return count[a.ID] - count[b.ID] }).ID
	var always, slot, heard, nearest, five []guess
	for _, r := range filed {
		always = append(always, guess{r.Group, biggest})
		votes, voices, sims := map[int64]float64{}, map[int64]float64{}, []struct {
			sim   float64
			group int64
		}{}
		for _, o := range filed {
			if o.ID == r.ID {
				continue
			}
			if o.Started.Weekday() == r.Started.Weekday() && math.Abs(clock(o.Started)-clock(r.Started)) <= 0.5 {
				votes[o.Group]++
			}
			for _, p := range r.people {
				if slices.Contains(o.people, p) {
					voices[o.Group]++
				}
			}
			if r.vector != nil && o.vector != nil {
				sims = append(sims, struct {
					sim   float64
					group int64
				}{store.Cosine(r.vector, o.vector), o.Group})
			}
		}
		slot = append(slot, guess{r.Group, top(votes)})
		heard = append(heard, guess{r.Group, top(voices)})
		slices.SortFunc(sims, func(a, b struct {
			sim   float64
			group int64
		}) int {
			return cmp.Compare(b.sim, a.sim)
		})
		if len(sims) > 0 {
			nearest = append(nearest, guess{r.Group, sims[0].group})
			k := map[int64]float64{}
			for _, s := range sims[:min(5, len(sims))] {
				k[s.group]++
			}
			five = append(five, guess{r.Group, top(k)})
		}
	}
	fmt.Println("| Signal | Answered | Right | Wrong | Accuracy on all |")
	fmt.Println("|---|---:|---:|---:|---:|")
	for _, s := range []struct {
		name string
		g    []guess
	}{
		{"always the biggest project", always},
		{"the same weekday and hour (±30 min), most common project", slot},
		{"the people heard, most shared project", heard},
		{"the nearest summary by search vector", nearest},
		{"the five nearest summaries, most common project", five},
	} {
		answered, right := 0, 0
		for _, g := range s.g {
			if g.project != 0 {
				answered++
				if g.project == g.truth {
					right++
				}
			}
		}
		fmt.Printf("| %s | %d | %d | %d | %.0f%% |\n", s.name, answered, right, answered-right, 100*float64(right)/float64(len(filed)))
	}
	fmt.Println()
	fmt.Println("Per project, recall (right / filed there) for each signal:")
	fmt.Println()
	fmt.Println("| Project | Filed | Slot | People | Nearest | Five nearest |")
	fmt.Println("|---|---:|---:|---:|---:|---:|")
	for _, g := range groups {
		if count[g.ID] == 0 {
			continue
		}
		fmt.Printf("| %d | %d | %s | %s | %s | %s |\n", g.ID, count[g.ID], recall(slot, g.ID), recall(heard, g.ID), recall(nearest, g.ID), recall(five, g.ID))
	}
	fmt.Println()
}

func recall(gs []guess, group int64) string {
	n, right := 0, 0
	for _, g := range gs {
		if g.truth == group {
			n++
			if g.project == group {
				right++
			}
		}
	}
	return fmt.Sprintf("%d/%d", right, n)
}

func top(votes map[int64]float64) int64 {
	best, at := int64(0), 0.0
	for g, v := range votes {
		if v > at || (v == at && g < best) {
			best, at = g, v
		}
	}
	return best
}

func clock(t time.Time) float64 { return float64(t.Hour()) + float64(t.Minute())/60 }

func report(groups []store.Group, filed, loose []rec, done map[int64]answer, name string) {
	var on []answer
	for _, r := range filed {
		if a, ok := done[r.ID]; ok {
			on = append(on, a)
		}
	}
	fmt.Printf("## The model (%s): %d filed recordings\n\n", name, len(on))
	right, none := 0, 0
	credits, in, outs, secs := 0.0, int64(0), int64(0), 0.0
	for _, a := range on {
		if a.Project == a.Truth {
			right++
		}
		if a.Project == 0 {
			none++
		}
		credits, in, outs, secs = credits+a.Credits, in+a.In, outs+a.Out, secs+a.Seconds
	}
	if len(on) == 0 {
		return
	}
	n := float64(len(on))
	fmt.Printf("Right %d (%.0f%%), no project %d, wrong project %d. Per recording: %.2f AI Credits, %.0f tokens in, %.0f out, %.1f s.\n\n",
		right, 100*float64(right)/n, none, len(on)-right-none, credits/n, float64(in)/n, float64(outs)/n, secs/n)
	fmt.Println("| Confidence at least | Answered with a project | Right | Wrong | Precision | Share of all filed |")
	fmt.Println("|---:|---:|---:|---:|---:|---:|")
	for _, t := range []int{0, 50, 60, 70, 80, 85, 90, 95} {
		k, ok := 0, 0
		for _, a := range on {
			if a.Project != 0 && a.Confidence >= t {
				k++
				if a.Project == a.Truth {
					ok++
				}
			}
		}
		fmt.Printf("| %d | %d | %d | %d | %s | %.0f%% |\n", t, k, ok, k-ok, pct(ok, k), 100*float64(ok)/n)
	}
	fmt.Println()
	fmt.Println("| Project | Filed | Answered there | Right | Precision | Recall | Went to no project | Went elsewhere |")
	fmt.Println("|---|---:|---:|---:|---:|---:|---:|---:|")
	for _, g := range groups {
		filedThere, there, ok, nowhere, elsewhere := 0, 0, 0, 0, 0
		for _, a := range on {
			if a.Truth == g.ID {
				filedThere++
				switch a.Project {
				case g.ID:
				case 0:
					nowhere++
				default:
					elsewhere++
				}
			}
			if a.Project == g.ID {
				there++
				if a.Truth == g.ID {
					ok++
				}
			}
		}
		if filedThere+there == 0 {
			continue
		}
		fmt.Printf("| %d | %d | %d | %d | %s | %s | %d | %d |\n", g.ID, filedThere, there, ok, pct(ok, there), pct(ok, filedThere), nowhere, elsewhere)
	}
	fmt.Println()
	var wrong []string
	for _, a := range on {
		if a.Project != a.Truth {
			wrong = append(wrong, fmt.Sprintf("%d (filed %d, answered %d at %d)", a.ID, a.Truth, a.Project, a.Confidence))
		}
	}
	fmt.Printf("Not right: %s\n\n", strings.Join(wrong, "; "))

	var asked []answer
	for _, r := range loose {
		if a, ok := done[r.ID]; ok {
			asked = append(asked, a)
		}
	}
	if len(asked) == 0 {
		return
	}
	fmt.Printf("## Unfiled recordings: %d asked\n\n", len(asked))
	fmt.Println("| Answer | All | Confidence 90+ | 80–89 | 70–79 | under 70 |")
	fmt.Println("|---|---:|---:|---:|---:|---:|")
	for _, g := range append([]store.Group{{ID: 0}}, groups...) {
		var row [5]int
		for _, a := range asked {
			if a.Project != g.ID {
				continue
			}
			row[0]++
			switch {
			case a.Confidence >= 90:
				row[1]++
			case a.Confidence >= 80:
				row[2]++
			case a.Confidence >= 70:
				row[3]++
			default:
				row[4]++
			}
		}
		if row[0] > 0 {
			fmt.Printf("| %d | %d | %d | %d | %d | %d |\n", g.ID, row[0], row[1], row[2], row[3], row[4])
		}
	}
	fmt.Println()
}

func pct(a, b int) string {
	if b == 0 {
		return "–"
	}
	return fmt.Sprintf("%.0f%%", 100*float64(a)/float64(b))
}

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
