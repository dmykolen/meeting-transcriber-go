package library

/*
#cgo LDFLAGS: -framework IOKit -framework CoreFoundation
#include <IOKit/IOKitLib.h>
#include <CoreFoundation/CoreFoundation.h>
#include <stdlib.h>

static double property(const char *class, CFStringRef table, CFStringRef key) {
	io_service_t service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching(class));
	if (!service) return -1;
	CFTypeRef value = IORegistryEntryCreateCFProperty(service, table ? table : key, kCFAllocatorDefault, 0);
	IOObjectRelease(service);
	if (!value) return -1;
	CFTypeRef number = value;
	if (table) number = CFGetTypeID(value) == CFDictionaryGetTypeID() ? CFDictionaryGetValue(value, key) : NULL;
	double out = -1;
	if (number && CFGetTypeID(number) == CFNumberGetTypeID()) CFNumberGetValue(number, kCFNumberDoubleType, &out);
	CFRelease(value);
	return out;
}

static double gpuBusy(void) { return property("IOAccelerator", CFSTR("PerformanceStatistics"), CFSTR("Device Utilization %")); }
static double loadAverage(void) { double load; return getloadavg(&load, 1) == 1 ? load : -1; }
*/
import "C"

import (
	"math"
	"runtime"

	"github.com/ebitengine/purego"
)

const (
	hidSystemState                                                     = 1
	leftDown, rightDown, otherDown, keyDown, flagsChanged, scrollWheel = 1, 3, 25, 10, 12, 22
)

var since func(state int32, event uint32) float64

func init() {
	lib, err := purego.Dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", purego.RTLD_LAZY)
	if err != nil {
		panic(err)
	}
	purego.RegisterLibFunc(&since, lib, "CGEventSourceSecondsSinceLastEventType")
}

func sinceHands() float64 {
	least := math.Inf(1)
	for _, event := range []uint32{leftDown, rightDown, otherDown, keyDown, flagsChanged, scrollWheel} {
		least = min(least, since(hidSystemState, event))
	}
	return least
}

func occupied() string {
	switch {
	case sinceHands() < 5*60:
		return "user"
	case float64(C.loadAverage()) >= float64(runtime.NumCPU())/2, C.gpuBusy() >= 50:
		return "busy"
	}
	return ""
}
