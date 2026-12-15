//go:build !windows && !darwin

package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"sync"
)

// Stub backend used for development and automated tests on non-Windows systems.
// It records every action so tests can assert on what the phone asked for.
const realBackend = false

var (
	stubMu   sync.Mutex
	stubLog  []string
	stubClip = "نص من الكمبيوتر"
	stubX    = 500
	stubY    = 300
)

func rec(f string, a ...any) {
	stubMu.Lock()
	stubLog = append(stubLog, fmt.Sprintf(f, a...))
	if len(stubLog) > 2000 {
		stubLog = stubLog[1000:]
	}
	stubMu.Unlock()
}

func beInit()           {}
func beMove(dx, dy int) { stubX += dx; stubY += dy; rec("move %d %d", dx, dy) }
func beMoveAbs(nx, ny float64) {
	stubX, stubY = int(nx*1920), int(ny*1080)
	rec("abs %.3f %.3f", nx, ny)
}
func beCursor() (int, int)      { return stubX, stubY }
func beButton(b int, down bool) { rec("button %d %v", b, down) }
func beWheel(dx, dy int)        { rec("wheel %d %d", dx, dy) }
func beText(s string)           { rec("text %s", s) }
func beClipGet() string         { return stubClip }
func beClipSet(s string) bool {
	stubMu.Lock()
	stubClip = s
	stubSeq++
	stubMu.Unlock()
	rec("clipset %s", s)
	return true
}
func beFocus(h uint64)           { rec("focus %d", h) }
func beWinOp(h uint64, o string) { rec("winop %d %s", h, o) }
func beOpen(t string) error      { rec("open %s", t); return nil }
func beOpenUI(u string)          { beOpen(u) }
func beAutostartGet() bool       { return false }
func beAutostartSet(on bool)     {}
func beSingleInstance() bool     { return true }
func beSelfUpdate() error        { return nil }
func beAutoUpdateOK() bool       { return false }
func bePauseMedia(on bool)       { rec("pause %v", on) }

var stubSeq uint32

func beClipSeq() uint32       { stubMu.Lock(); defer stubMu.Unlock(); return stubSeq }
func bePerm() map[string]bool { return map[string]bool{} }
func beOpenPerm(string)       {}
func beZoom(d int)            { rec("zoom %d", d) }

var pasteKeys = []string{"ctrl", "v"}

func beStats() Stats { return Stats{CPU: 37, RAM: 52, Batt: 80, AC: 1} }
func beKey(name string, down bool) bool {
	if _, ok := vkTable[name]; !ok {
		rec("badkey %s", name)
		return false
	}
	rec("key %s %v", name, down)
	return true
}
func beActive() (string, string) {
	if b, err := os.ReadFile(filepath.Join(os.TempDir(), "aswany-active.txt")); err == nil {
		return string(bytes.TrimSpace(b)), "Test Window"
	}
	return "explorer.exe", "Desktop"
}
func beWindows() []WinInfo {
	return []WinInfo{{1, "Adobe After Effects 2026 - reel.aep", "afterfx.exe"}, {2, "YouTube - Google Chrome", "chrome.exe"}, {3, "Export", "explorer.exe"}}
}
func bePower(op string, after int) error { rec("power %s %d", op, after); return nil }
func beApps() []AppLink {
	return []AppLink{{"Adobe After Effects 2026", "ae"}, {"Adobe Photoshop 2026", "ps"}, {"Google Chrome", "chrome"}}
}
func beDownloadsDir() string { return filepath.Join(os.TempDir(), "aswany-remote-downloads") }
func beConfigDir() string {
	if d := os.Getenv("ASWANY_CONFIG"); d != "" {
		return d
	}
	return filepath.Join(os.TempDir(), "aswany-remote-config")
}
func beShot(maxW, q int) ([]byte, ShotInfo, error) {
	w, h := 640, 360
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(30 + x/8), uint8(40 + y/6), 90, 255})
		}
	}
	var out bytes.Buffer
	jpeg.Encode(&out, img, &jpeg.Options{Quality: 60})
	return out.Bytes(), ShotInfo{SW: 1920, SH: 1080, CX: stubX, CY: stubY, W: w, H: h}, nil
}

func runTray(s *Server)            { select {} }
func trayNotify(title, msg string) { rec("notify %s | %s", title, msg) }

func stubLines(clear bool) []string {
	stubMu.Lock()
	defer stubMu.Unlock()
	out := append([]string(nil), stubLog...)
	if clear {
		stubLog = nil
	}
	return out
}
