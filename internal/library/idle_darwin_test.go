package library

import (
	"math"
	"testing"
)

func TestTheMacSaysHowLongSinceAKeyClickOrScroll(t *testing.T) {
	if s := sinceHands(); math.IsNaN(s) || math.IsInf(s, 0) || s < 0 {
		t.Fatalf("seconds since the last key press, click or scroll: %v", s)
	}
}
