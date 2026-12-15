//go:build darwin

package main

import (
	"context"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Spotify and Apple Music report what they play through AppleScript; for anything else
// (browsers, video players) macOS only tells us whether some app is producing sound.
const macNowPlaying = `set o to ""
try
	if application "Spotify" is running then
		tell application "Spotify"
			set o to "Spotify" & tab & (player state as text) & tab & (name of current track) & tab & (artist of current track) & tab & (player position as text) & tab & ((duration of current track) / 1000 as text) & tab & (artwork url of current track)
		end tell
	end if
end try
if o is "" then
	try
		if application "Music" is running then
			tell application "Music"
				if player state is not stopped then set o to "Music" & tab & (player state as text) & tab & (name of current track) & tab & (artist of current track) & tab & (player position as text) & tab & (duration of current track as text) & tab & ""
			end tell
		end if
	end try
end if
set v to get volume settings
return o & linefeed & (output volume of v as text) & tab & (output muted of v as text)`

func osaOut(script string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, "osascript", "-e", script).Output()
	return strings.TrimSpace(string(out))
}

func num(s string) float64 {
	f, _ := strconv.ParseFloat(strings.ReplaceAll(strings.TrimSpace(s), ",", "."), 64)
	return f
}

func audioActive() bool {
	out, err := exec.Command("pmset", "-g", "assertions").Output()
	if err != nil {
		return false
	}
	for _, l := range strings.Split(string(out), "\n") {
		if strings.Contains(l, "com.apple.audio") && strings.Contains(l, "PreventUserIdle") {
			return true
		}
	}
	return false
}

func startMedia(on func(MediaState)) (func(string, float64), func(), error) {
	var mu sync.Mutex
	src := ""
	kick := make(chan struct{}, 1)
	done := make(chan struct{})
	lastArt := "x"
	poll := func() {
		out := osaOut(macNowPlaying)
		lines := strings.SplitN(out, "\n", 2)
		ms := MediaState{St: "idle", Vol: -1}
		if len(lines) == 2 {
			v := strings.Split(lines[1], "\t")
			if len(v) == 2 {
				ms.Vol = int(num(v[0]))
				ms.Muted = strings.TrimSpace(v[1]) == "true"
			}
		}
		f := strings.Split(lines[0], "\t")
		cur := ""
		if len(f) >= 7 && f[0] != "" {
			cur = f[0]
			ms.App = f[0]
			switch strings.TrimSpace(f[1]) {
			case "playing":
				ms.St = "playing"
			case "paused":
				ms.St = "paused"
			default:
				ms.St = "stopped"
			}
			ms.Title, ms.Artist = f[2], f[3]
			ms.Pos, ms.Dur, ms.CanSeek = num(f[4]), num(f[5]), true
			art := strings.TrimSpace(f[6])
			if art != lastArt {
				lastArt = art
				ms.Art = art
				if art == "" {
					ms.Art = "-"
				}
			}
		} else {
			if audioActive() {
				ms.St = "playing"
			}
			if lastArt != "" {
				lastArt = ""
				ms.Art = "-"
			}
		}
		mu.Lock()
		src = cur
		mu.Unlock()
		on(ms)
	}
	go func() {
		for {
			poll()
			select {
			case <-done:
				return
			case <-kick:
				time.Sleep(250 * time.Millisecond)
			case <-time.After(1500 * time.Millisecond):
			}
		}
	}()
	send := func(op string, v float64) {
		mu.Lock()
		app := src
		mu.Unlock()
		tell := func(s string) { osaOut(`tell application "` + app + `" to ` + s) }
		vs := strconv.FormatFloat(v, 'f', 1, 64)
		switch op {
		case "toggle":
			if app != "" {
				tell("playpause")
			} else {
				beKey("play", true)
			}
		case "next":
			if app != "" {
				tell("next track")
			} else {
				beKey("next", true)
			}
		case "prev":
			if app != "" {
				tell("previous track")
			} else {
				beKey("prev", true)
			}
		case "seek":
			if app != "" {
				tell("set player position to (player position + " + vs + ")")
			} else if v < 0 {
				tapKeys([]string{"left"})
			} else {
				tapKeys([]string{"right"})
			}
		case "seekto":
			if app != "" {
				tell("set player position to " + vs)
			}
		case "vol":
			osaOut("set volume output volume " + strconv.Itoa(int(v)) + " without output muted")
		case "mute":
			osaOut("set volume output muted (not (output muted of (get volume settings)))")
		}
		select {
		case kick <- struct{}{}:
		default:
		}
	}
	stop := func() { close(done) }
	return send, stop, nil
}
