//go:build darwin

package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc -mmacosx-version-min=11.0 -Wno-deprecated-declarations
#cgo LDFLAGS: -framework Cocoa -framework WebKit -Wl,-weak_framework,ScreenCaptureKit -framework ApplicationServices -framework CoreGraphics -mmacosx-version-min=11.0
#include <stdlib.h>
#include "mac_darwin.h"
*/
import "C"

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

const realBackend = true

var pasteKeys = []string{"cmd", "v"}

// macOS virtual key codes (kVK_*).
var macKeys = map[string]int{
	"a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14,
	"r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27,
	"8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "enter": 36, "l": 37, "j": 38, "'": 39,
	"k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50,
	"backspace": 51, "esc": 53, "cmd": 55, "win": 55, "shift": 56, "caps": 57, "alt": 58, "ctrl": 59,
	"num.": 65, "num*": 67, "num+": 69, "numlock": 71, "num/": 75, "num-": 78,
	"num0": 82, "num1": 83, "num2": 84, "num3": 85, "num4": 86, "num5": 87, "num6": 88, "num7": 89, "num8": 91, "num9": 92,
	"f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109,
	"f11": 103, "f12": 111, "f13": 105, "f14": 107, "f15": 113, "f16": 106, "f17": 64, "f18": 79, "f19": 80, "f20": 90,
	"ins": 114, "home": 115, "pgup": 116, "del": 117, "end": 119, "pgdn": 121,
	"left": 123, "right": 124, "down": 125, "up": 126,
}

// NX_KEYTYPE_* media keys.
var macMedia = map[string]int{"volup": 0, "voldown": 1, "mute": 7, "play": 16, "next": 17, "prev": 18}

// Keys that exist on Windows keyboards but have no Mac equivalent: accepted and ignored.
var macNoop = map[string]bool{"prtsc": true, "pause": true, "scroll": true, "menu": true, "stop": true, "browserback": true, "browserfwd": true, "f21": true, "f22": true, "f23": true, "f24": true}

func beInit() {
	C.mac_ax_trusted(1) // asks once for Accessibility, needed to move the mouse and type
}

func beMove(dx, dy int) { C.mac_move(C.double(dx), C.double(dy)) }

var (
	monMu  sync.Mutex
	monL   float64
	monT   float64
	monW   float64
	monH   float64
	monSet bool
)

func beMoveAbs(nx, ny float64) {
	monMu.Lock()
	l, t, w, h, ok := monL, monT, monW, monH, monSet
	monMu.Unlock()
	if !ok {
		var x, y, cl, ct, cw, ch C.double
		C.mac_cursor(&x, &y)
		C.mac_display(x, y, &cl, &ct, &cw, &ch)
		l, t, w, h = float64(cl), float64(ct), float64(cw), float64(ch)
	}
	C.mac_moveto(C.double(l+nx*w), C.double(t+ny*h))
}

func beCursor() (int, int) {
	var x, y C.double
	C.mac_cursor(&x, &y)
	return int(x), int(y)
}

func beButton(b int, down bool) {
	d := 0
	if down {
		d = 1
	}
	C.mac_button(C.int(b), C.int(d))
}

var wheelMu sync.Mutex
var wheelX, wheelY float64

// beWheel takes Windows wheel units (120 per notch) and scrolls by pixels.
func beWheel(dx, dy int) {
	wheelMu.Lock()
	wheelX += -float64(dx) * 0.4
	wheelY += float64(dy) * 0.4
	ix, iy := int(wheelX), int(wheelY)
	wheelX -= float64(ix)
	wheelY -= float64(iy)
	wheelMu.Unlock()
	if ix != 0 || iy != 0 {
		C.mac_scroll(C.int(ix), C.int(iy))
	}
}

func beZoom(d int) {
	if d > 0 {
		tapKeys([]string{"cmd", "="})
	} else {
		tapKeys([]string{"cmd", "-"})
	}
}

func beKey(name string, down bool) bool {
	if k, ok := macMedia[name]; ok {
		if down {
			C.mac_media(C.int(k))
		}
		return true
	}
	if macNoop[name] {
		return true
	}
	kc, ok := macKeys[name]
	if !ok {
		return false
	}
	d := 0
	if down {
		d = 1
	}
	C.mac_key(C.int(kc), C.int(d))
	return true
}

func macTypeRun(s string) {
	if s == "" {
		return
	}
	cs := C.CString(s)
	C.mac_text(cs)
	C.free(unsafe.Pointer(cs))
}

func beText(s string) {
	var run strings.Builder
	for _, r := range s {
		switch r {
		case '\n', '\t':
			macTypeRun(run.String())
			run.Reset()
			k := "enter"
			if r == '\t' {
				k = "tab"
			}
			beKey(k, true)
			beKey(k, false)
		case '\r':
		default:
			run.WriteRune(r)
		}
	}
	macTypeRun(run.String())
}

func utf8Env() []string { return append(os.Environ(), "LANG=en_US.UTF-8", "LC_ALL=en_US.UTF-8") }

func beClipGet() string {
	c := exec.Command("pbpaste")
	c.Env = utf8Env()
	out, err := c.Output()
	if err != nil {
		return ""
	}
	return string(out)
}

func beClipSet(s string) bool {
	c := exec.Command("pbcopy")
	c.Env = utf8Env()
	c.Stdin = strings.NewReader(s)
	return c.Run() == nil
}

var shotMu sync.Mutex
var screenAsked bool

func beShot(maxW, q, mon int) ([]byte, ShotInfo, error) {
	shotMu.Lock()
	defer shotMu.Unlock()
	var info ShotInfo
	if maxW < 160 {
		maxW = 160
	}
	var buf *C.uchar
	var w, h C.int
	var l, t, sw, sh, cx, cy C.double
	var idx, count C.int
	r := C.mac_shot(C.int(maxW), C.int(mon), &buf, &w, &h, &l, &t, &sw, &sh, &cx, &cy, &idx, &count)
	monMu.Lock()
	monL, monT, monW, monH, monSet = float64(l), float64(t), float64(sw), float64(sh), true
	monMu.Unlock()
	info = ShotInfo{SW: int(sw), SH: int(sh), CX: int(cx), CY: int(cy), Mon: int(idx), Count: int(count)}
	if r == -2 {
		if !screenAsked {
			screenAsked = true
			C.mac_screen_request()
		}
		return nil, info, errors.New("لازم تسمح لـ Aswany Remote بتسجيل الشاشة من System Settings ← Privacy & Security ← Screen Recording، وبعدها اقفل البرنامج وافتحه تاني")
	}
	if r != 0 || buf == nil {
		return nil, info, errors.New("مش قادر يصوّر الشاشة")
	}
	defer C.mac_free(unsafe.Pointer(buf))
	info.W, info.H = int(w), int(h)
	n := info.W * info.H * 4
	pix := C.GoBytes(unsafe.Pointer(buf), C.int(n))
	for i := 3; i < n; i += 4 {
		pix[i] = 255
	}
	img := &image.RGBA{Pix: pix, Stride: info.W * 4, Rect: image.Rect(0, 0, info.W, info.H)}
	if q < 20 || q > 95 {
		q = 60
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: q}); err != nil {
		return nil, info, err
	}
	return out.Bytes(), info, nil
}

func beActive() (string, string) {
	p := C.mac_front()
	if p == nil {
		return "", ""
	}
	defer C.free(unsafe.Pointer(p))
	return C.GoString(p), ""
}

func beWindows() []WinInfo {
	p := C.mac_running()
	if p == nil {
		return nil
	}
	s := C.GoString(p)
	C.free(unsafe.Pointer(p))
	var out []WinInfo
	for _, line := range strings.Split(s, "\n") {
		parts := strings.SplitN(line, "\t", 2)
		if len(parts) != 2 {
			continue
		}
		pid, err := strconv.Atoi(parts[0])
		if err != nil {
			continue
		}
		out = append(out, WinInfo{H: uint64(pid), Title: parts[1], Exe: ""})
	}
	return out
}

func beFocus(h uint64) { C.mac_activate(C.int(h)) }

func beWinOp(h uint64, op string) {
	switch op {
	case "close":
		C.mac_appop(C.int(h), 0)
	case "min":
		C.mac_appop(C.int(h), 1)
	case "max":
		C.mac_appop(C.int(h), 2)
	}
}

var (
	powMu    sync.Mutex
	powTimer *time.Timer
)

func osa(script string) error { return exec.Command("osascript", "-e", script).Run() }

func bePower(op string, after int) error {
	switch op {
	case "lock":
		tapKeys([]string{"ctrl", "cmd", "q"})
	case "screenoff":
		return exec.Command("pmset", "displaysleepnow").Run()
	case "sleep":
		go exec.Command("pmset", "sleepnow").Run()
	case "off", "restart":
		script := `tell application "System Events" to shut down`
		if op == "restart" {
			script = `tell application "System Events" to restart`
		}
		powMu.Lock()
		if powTimer != nil {
			powTimer.Stop()
		}
		if after <= 0 {
			powTimer = nil
			powMu.Unlock()
			return osa(script)
		}
		powTimer = time.AfterFunc(time.Duration(after)*time.Second, func() { osa(script) })
		powMu.Unlock()
	case "cancel":
		powMu.Lock()
		defer powMu.Unlock()
		if powTimer == nil || !powTimer.Stop() {
			powTimer = nil
			return errors.New("nothing scheduled")
		}
		powTimer = nil
	default:
		return errors.New("unknown op")
	}
	return nil
}

func beOpen(target string) error { return exec.Command("open", target).Start() }

func beReveal(p string) { exec.Command("open", "-R", p).Start() }

// beOpenUI shows the settings page in the app's own window.
func beOpenUI(u string) {
	cs := C.CString(u)
	C.mac_window_open(cs)
	C.free(unsafe.Pointer(cs))
}

func beOpenControl(u, title string) {
	cu, ct := C.CString(u), C.CString(title)
	C.mac_control_open(cu, ct)
	C.free(unsafe.Pointer(cu))
	C.free(unsafe.Pointer(ct))
}

func beCharDown(r rune) func() {
	beText(string(r))
	return nil
}

func beApps() []AppLink {
	home, _ := os.UserHomeDir()
	roots := []string{"/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", filepath.Join(home, "Applications")}
	seen := map[string]bool{}
	var out []AppLink
	add := func(p string) {
		name := strings.TrimSuffix(filepath.Base(p), ".app")
		low := strings.ToLower(name)
		if seen[low] || strings.Contains(low, "uninstall") {
			return
		}
		seen[low] = true
		out = append(out, AppLink{Name: name, Path: p})
	}
	for _, root := range roots {
		ents, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, e := range ents {
			p := filepath.Join(root, e.Name())
			if strings.HasSuffix(e.Name(), ".app") {
				add(p)
				continue
			}
			if !e.IsDir() {
				continue
			}
			// Adobe and others keep the .app one folder down.
			sub, err := os.ReadDir(p)
			if err != nil {
				continue
			}
			for _, s := range sub {
				if strings.HasSuffix(s.Name(), ".app") {
					add(filepath.Join(p, s.Name()))
				}
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out
}

var (
	battMu   sync.Mutex
	battAt   time.Time
	battPct  = -1
	battAC   int
	battPctR = regexp.MustCompile(`(\d+)%`)
)

func beStats() Stats {
	var cpu, ram C.int
	C.mac_stats(&cpu, &ram)
	s := Stats{CPU: int(cpu), RAM: int(ram), Batt: -1}
	battMu.Lock()
	if time.Since(battAt) > 30*time.Second {
		battAt = time.Now()
		if out, err := exec.Command("pmset", "-g", "batt").Output(); err == nil {
			txt := string(out)
			battPct = -1
			if m := battPctR.FindStringSubmatch(txt); m != nil && strings.Contains(txt, "InternalBattery") {
				battPct, _ = strconv.Atoi(m[1])
			}
			battAC = 0
			if strings.Contains(txt, "AC Power") {
				battAC = 1
			}
		}
	}
	s.Batt, s.AC = battPct, battAC
	battMu.Unlock()
	return s
}

func beDownloadsDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Downloads", "Aswany Remote")
}

func beConfigDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Library", "Application Support", "AswanyRemote")
}

func agentPath() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", "com.aswany.remote.plist")
}

func beAutostartGet() bool {
	_, err := os.Stat(agentPath())
	return err == nil
}

func beAutostartSet(on bool) {
	if !on {
		os.Remove(agentPath())
		return
	}
	exe, err := os.Executable()
	if err != nil {
		return
	}
	esc := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(exe)
	plist := `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.aswany.remote</string>
<key>ProgramArguments</key><array><string>` + esc + `</string><string>--tray</string></array>
<key>RunAtLoad</key><true/>
<key>ProcessType</key><string>Interactive</string>
</dict></plist>
`
	os.MkdirAll(filepath.Dir(agentPath()), 0o755)
	os.WriteFile(agentPath(), []byte(plist), 0o644)
}

var lockFile *os.File

func beSingleInstance() bool {
	os.MkdirAll(beConfigDir(), 0o700)
	f, err := os.OpenFile(filepath.Join(beConfigDir(), "run.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return true
	}
	if syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		f.Close()
		return false
	}
	lockFile = f
	return true
}

// beApplyUpdate runs the one-line installer in its own process group so it survives our exit.
func beApplyUpdate(to int, prog func(got, size int64), step func(string)) error {
	step("installing")
	// The script downloads first and only then closes this copy, so coming back here means it failed.
	// Its output goes to a file: a pipe to this copy would break when this copy is closed.
	lg := filepath.Join(beConfigDir(), "update.log")
	c := exec.Command("/bin/sh", "-c", `S=$(curl -fsSL "$1install-mac.sh") || exit 1; printf '%s\n' "$S" | /bin/sh`, "sh", pagesURL)
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if f, err := os.Create(lg); err == nil {
		defer f.Close()
		c.Stdout, c.Stderr = f, f
	}
	if err := c.Run(); err != nil {
		return userError{"تنزيل نسخة الماك أو تثبيتها فشل. جرّب من صفحة التحميل.", err}
	}
	return nil
}

// beRestart starts another copy that waits for this one to close. It goes through "open", like a
// double click would, so macOS keeps the app's permissions.
func beRestart(exe string) error {
	if i := strings.Index(exe, ".app/Contents/MacOS/"); i > 0 {
		out, err := exec.Command("open", "-n", exe[:i+4], "--args", "--tray", "--wait").CombinedOutput()
		if err != nil {
			return errors.New("open: " + err.Error() + " " + strings.TrimSpace(string(out)))
		}
		return nil
	}
	c := exec.Command(exe, "--tray", "--wait")
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	return c.Start()
}

func trayRemove() {} // the menu bar icon goes away with the program

func beClipSeq() uint32 { return uint32(C.mac_clip_count()) }

// bePauseMedia: macOS has no "pause only" key, so mute the sound during a call instead.
func bePauseMedia(on bool) {
	v := "false"
	if on {
		v = "true"
	}
	go osa("set volume output muted " + v)
}

// Updates keep the Mac permissions only when the app has a stable signature.
func beAutoUpdateOK() bool {
	exe, err := os.Executable()
	if err != nil {
		return false
	}
	out, _ := exec.Command("codesign", "-dv", exe).CombinedOutput()
	return len(out) > 0 && !strings.Contains(string(out), "Signature=adhoc")
}

func bePerm() map[string]bool {
	return map[string]bool{"ax": C.mac_ax_trusted(0) == 1, "screen": C.mac_screen_ok() == 1}
}

func beOpenPerm(which string) {
	switch which {
	case "ax":
		C.mac_ax_trusted(1)
		beOpen("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
	case "reset":
		exec.Command("tccutil", "reset", "Accessibility", "com.aswany.remote.mac").Run()
		exec.Command("tccutil", "reset", "ScreenCapture", "com.aswany.remote.mac").Run()
		C.mac_ax_trusted(1)
		beOpen("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
	case "screen":
		C.mac_screen_request()
		beOpen("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
	}
}

func trayNotify(title, msg string) {
	q := func(s string) string { return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"` }
	go exec.Command("osascript", "-e", "display notification "+q(msg)+" with title "+q(title)).Run()
}

func stubLines(clear bool) []string { return nil }

// Games read normal key events on the Mac.
func beGameKey(name string, down bool) bool { return beKey(name, down) }

// beStayAwake tells macOS someone is using the computer (as the mouse would).
func beStayAwake() { go exec.Command("caffeinate", "-i", "-t", "40").Run() }

func stubBlocked() bool { return false }
func stubUnblock() bool { return true }
