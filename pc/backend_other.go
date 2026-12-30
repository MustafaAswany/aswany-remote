//go:build !windows && !darwin

package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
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

// The stub plays an administrator window in front while ASWANY_ADMIN names an existing file.
func stubBlocked() bool {
	_, err := os.Stat(os.Getenv("ASWANY_ADMIN"))
	return err == nil
}
func stubUnblock() bool { os.Remove(os.Getenv("ASWANY_ADMIN")); return !stubBlocked() }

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
func beOpenControl(u, _ string)  { beOpen(u) }
func beCharDown(r rune) func() {
	if r > 126 { // stands for a letter the PC's current keyboard language does not have
		beText(string(r))
		return nil
	}
	rec("char %c down", r)
	return func() { rec("char %c up", r) }
}
func beAutostartGet() bool   { return false }
func beAutostartSet(on bool) {}
func beSingleInstance() bool { return true }
func beAutoUpdateOK() bool   { return false }
func bePauseMedia(on bool)   { rec("pause %v", on) }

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
func beShot(maxW, q, mon int) ([]byte, ShotInfo, error) {
	if p := os.Getenv("ASWANY_SHOT"); p != "" {
		return stubPicture(p, maxW, q)
	}
	w, h := 640, 360
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(30 + x/8), uint8(40 + y/6), 90, 255})
		}
	}
	var out bytes.Buffer
	jpeg.Encode(&out, img, &jpeg.Options{Quality: 60})
	if mon < 1 || mon > 2 {
		mon = 1
	}
	return out.Bytes(), ShotInfo{SW: 1920, SH: 1080, CX: stubX, CY: stubY, W: w, H: h, Mon: mon, Count: 2}, nil
}

// stubPicture serves a picture file as the PC's screen (ASWANY_SHOT=screen.png), to see the real layout in tests.
func stubPicture(p string, maxW, q int) ([]byte, ShotInfo, error) {
	f, err := os.Open(p)
	if err != nil {
		return nil, ShotInfo{}, err
	}
	defer f.Close()
	src, _, err := image.Decode(f)
	if err != nil {
		return nil, ShotInfo{}, err
	}
	b := src.Bounds()
	w := min(max(maxW, 160), b.Dx())
	h := b.Dy() * w / b.Dx()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, src.At(b.Min.X+x*b.Dx()/w, b.Min.Y+y*b.Dy()/h))
		}
	}
	var out bytes.Buffer
	err = jpeg.Encode(&out, img, &jpeg.Options{Quality: min(max(q, 20), 95)})
	return out.Bytes(), ShotInfo{SW: b.Dx(), SH: b.Dy(), CX: stubX * b.Dx() / 1920, CY: stubY * b.Dy() / 1080, W: w, H: h, Mon: 1, Count: 1}, err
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

// ---- fake media for tests ----
var stubMedia = MediaState{St: "paused", Title: "أغنية تجربة", Artist: "فنان", App: "Spotify.exe", Pos: 42, Dur: 215, Vol: 35, CanSeek: true}

func startMedia(on func(MediaState)) (func(string, float64), func(), error) {
	done := make(chan struct{})
	first := true
	emit := func() {
		stubMu.Lock()
		ms := stubMedia
		stubMu.Unlock()
		if first {
			ms.Art = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPSc2NCcgaGVpZ2h0PSc2NCc+PHJlY3Qgd2lkdGg9JzY0JyBoZWlnaHQ9JzY0JyBmaWxsPScjMWU4YWQ2Jy8+PGNpcmNsZSBjeD0nMzInIGN5PSczMicgcj0nMTgnIGZpbGw9JyNmNWE1MjQnLz48L3N2Zz4="
			first = false
		}
		on(ms)
	}
	go func() {
		for {
			emit()
			select {
			case <-done:
				return
			case <-time.After(time.Second):
				stubMu.Lock()
				if stubMedia.St == "playing" {
					stubMedia.Pos++
				}
				stubMu.Unlock()
			}
		}
	}()
	send := func(op string, v float64) {
		rec("media %s %g", op, v)
		stubMu.Lock()
		switch op {
		case "toggle":
			if stubMedia.St == "playing" {
				stubMedia.St = "paused"
			} else {
				stubMedia.St = "playing"
			}
		case "vol":
			stubMedia.Vol = int(v)
			stubMedia.Muted = false
		case "mute":
			stubMedia.Muted = !stubMedia.Muted
		case "seek":
			stubMedia.Pos += v
		case "seekto":
			stubMedia.Pos = v
		}
		stubMu.Unlock()
		emit()
	}
	return send, func() { close(done) }, nil
}

func beReveal(p string) { rec("reveal %s", p) }

func beGameKey(name string, down bool) bool { return beKey(name, down) }

// test stand-in for the virtual game controller
const padSupported = true

var (
	stubPadOK      = os.Getenv("ASWANY_NOPAD") == ""
	stubPadPlugged bool
	stubPadLast    string
)

func padReady() bool { return stubPadOK }
func padPlug() bool {
	if stubPadOK && !stubPadPlugged {
		stubPadPlugged = true
		rec("pad plug")
	}
	return stubPadOK
}
func padUpdate(buttons uint16, lt, rt uint8, lx, ly int16) {
	s := fmt.Sprintf("pad b=%d lt=%d rt=%d lx=%d ly=%d", buttons, lt, rt, lx, ly)
	if s != stubPadLast {
		stubPadLast = s
		rec("%s", s)
	}
}
func padUnplug() {
	if stubPadPlugged {
		stubPadPlugged = false
		rec("pad unplug")
	}
}
func padInstall() error {
	rec("pad install")
	go func() { time.Sleep(1500 * time.Millisecond); stubPadOK = true }()
	return nil
}
func padLibCheck() error { return nil }

func beStayAwake() {}

// beRestart: the stub has no single-copy lock, so the new copy simply starts a moment later.
func beRestart(exe string) error {
	return exec.Command("sh", "-c", `sleep 1; exec "$0" --tray --wait`, exe).Start()
}

func trayRemove() {}

func beApplyUpdate(to int, prog func(got, size int64), step func(string)) error {
	if os.Getenv("ASWANY_UPDFAIL") != "" {
		return userError{"التنزيل اتقطع. اتأكد من الإنترنت وجرّب تاني.", fmt.Errorf("test")}
	}
	for i := int64(1); i <= 20; i++ {
		prog(i*600000, 12000000)
		time.Sleep(100 * time.Millisecond)
	}
	step("installing")
	time.Sleep(time.Second)
	Version = verName(to)
	return nil
}
