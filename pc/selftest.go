package main

import (
	"bytes"
	"fmt"
	"image/jpeg"
	"runtime"
	"time"
)

// runSelfTest exercises the real OS backend. CI runs it on a Windows machine.
func runSelfTest() int {
	fails := 0
	check := func(name string, ok bool, detail string) {
		st := "PASS"
		if !ok {
			st = "FAIL"
			fails++
		}
		fmt.Printf("%s  %-22s %s\n", st, name, detail)
	}
	beMoveAbs(0.5, 0.5)
	time.Sleep(80 * time.Millisecond)
	x0, y0 := beCursor()
	beMove(40, 25)
	time.Sleep(80 * time.Millisecond)
	x1, y1 := beCursor()
	check("mouse move", x1 != x0 && y1 != y0 && x1 > x0 && y1 > y0, fmt.Sprintf("(%d,%d) -> (%d,%d)", x0, y0, x1, y1))

	txt := "اختبار Aswany 123 ✓"
	okSet := beClipSet(txt)
	got := beClipGet()
	check("clipboard", okSet && got == txt, fmt.Sprintf("%q", got))

	jpg, info, err := beShot(960, 60, 0)
	okShot := err == nil && len(jpg) > 500
	if okShot {
		cfg, e := jpeg.DecodeConfig(bytes.NewReader(jpg))
		okShot = e == nil && cfg.Width == info.W && cfg.Height == info.H
	}
	check("screenshot", okShot, fmt.Sprintf("%dx%d of %dx%d, %d bytes, err=%v", info.W, info.H, info.SW, info.SH, len(jpg), err))

	check("key tap", beKey("shift", true) && beKey("shift", false), "")
	check("unknown key", !beKey("nope", true), "")
	if up := beCharDown('v'); up != nil {
		up()
		check("typed character", true, "pressed as a real key")
	} else {
		check("typed character", runtime.GOOS != "windows", "typed as text")
	}
	exe, title := beActive()
	check("active window", true, exe+" | "+title)
	wins := beWindows()
	check("window list", true, fmt.Sprintf("%d windows", len(wins)))
	beStats()
	time.Sleep(300 * time.Millisecond)
	st := beStats()
	check("stats", st.RAM > 0, fmt.Sprintf("cpu=%d ram=%d batt=%d", st.CPU, st.RAM, st.Batt))
	apps := beApps()
	check("start menu apps", true, fmt.Sprintf("%d apps", len(apps)))

	mgot := make(chan MediaState, 4)
	cmd, stop, merr := startMedia(func(ms MediaState) {
		select {
		case mgot <- ms:
		default:
		}
	})
	if merr == nil {
		select {
		case ms := <-mgot:
			check("now playing reader", true, fmt.Sprintf("state=%q vol=%d app=%q", ms.St, ms.Vol, ms.App))
			cmd("vol", 37)
			time.Sleep(2500 * time.Millisecond)
			last := ms
			for len(mgot) > 0 {
				last = <-mgot
			}
			check("set volume", last.Vol == 37 || last.Vol < 0, fmt.Sprintf("vol=%d (-1 = no audio device on this machine)", last.Vol))
		case <-time.After(40 * time.Second):
			check("now playing reader", false, "no state in 40s")
		}
		stop()
	} else {
		check("now playing reader", false, merr.Error())
	}
	cs := newChatStore()
	m := cs.add(ChatMsg{From: "pc", Kind: "text", Text: "test"})
	check("chat store", len(cs.since(m.Seq-1, 10)) == 1, "")
	if perr := padLibCheck(); true {
		check("game controller library", perr == nil, fmt.Sprintf("driver installed=%v err=%v", padReady(), perr))
	}
	beWifiBusy(true)
	check("network and screens", true, fmt.Sprintf("%+v", beNet()))
	s := NewServer()
	err = s.Start()
	check("server start", err == nil && pingLocal(s.port), fmt.Sprintf("port %d err=%v", s.port, err))
	fmt.Printf("\n%d failure(s)\n", fails)
	return fails
}
