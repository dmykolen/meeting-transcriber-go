package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/engine"
	"github.com/dmykolen/meeting-transcriber-go/internal/media"
)

func main() {
	id, plan := "493", "16,8,4,2,16"
	if len(os.Args) > 1 {
		id = os.Args[1]
	}
	if len(os.Args) > 2 {
		plan = os.Args[2]
	}
	home := os.Getenv("HOME") + "/MeetingTranscriber"
	out, err := exec.Command("sqlite3", "-readonly", filepath.Join(home, "meetings.db"),
		"SELECT audio FROM recordings WHERE id="+id).Output()
	if err != nil || len(out) == 0 {
		fail("no such recording %s: %v", id, err)
	}
	path := filepath.Join(home, "recordings", strings.TrimSpace(string(out)))

	heard, err := media.Voices(path)
	if err != nil {
		fail("%v", err)
	}
	_, system, stereo := media.Sides(path)
	if !stereo {
		system = heard
	}
	seconds := float64(len(heard)) / media.Rate
	fmt.Printf("recording %s, %.1f min, %d cores\n\n", id, seconds/60, runtime.NumCPU())
	fmt.Printf("%7s  %12s %6s  %12s %6s  %9s %6s\n", "threads", "whisper", "cores", "speakers", "cores", "total", "cores")

	for _, n := range strings.Split(plan, ",") {
		threads, _ := strconv.Atoi(n)
		e, err := engine.Open(filepath.Join(home, "models"),
			engine.Options{Language: "uk", Threads: threads, Transcriber: "whisper"})
		if err != nil {
			fail("engine: %v", err)
		}
		w, wc := stage(func() { _, err = e.Transcribe(heard) })
		if err != nil {
			fail("transcribe: %v", err)
		}
		s, sc := stage(func() { _, err = e.Diarize(system) })
		if err != nil {
			fail("diarize: %v", err)
		}
		e.Close()
		fmt.Printf("%7d  %10.1f s %6.1f  %10.1f s %6.1f  %7.1f s %6.1f\n",
			threads, w.Seconds(), wc, s.Seconds(), sc, (w + s).Seconds(),
			(wc*w.Seconds()+sc*s.Seconds())/(w+s).Seconds())
	}
}

func stage(run func()) (time.Duration, float64) {
	before, began := cpu(), time.Now()
	run()
	took := time.Since(began)
	return took, (cpu() - before).Seconds() / took.Seconds()
}

func cpu() time.Duration {
	var u syscall.Rusage
	_ = syscall.Getrusage(syscall.RUSAGE_SELF, &u)
	return time.Duration(u.Utime.Nano() + u.Stime.Nano())
}

func fail(f string, a ...any) {
	fmt.Fprintf(os.Stderr, f+"\n", a...)
	os.Exit(1)
}
