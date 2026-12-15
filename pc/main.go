package main

import (
	"io"
	"log"
	"os"
	"path/filepath"
	"time"
)

// Version is injected by the build (-ldflags "-X main.Version=1.N").
var Version = "1.0"

func stubLogDump(w io.Writer, clear bool) {
	dumpStub(w, clear)
}

func main() {
	tray, selftest, wait := false, false, false
	for _, a := range os.Args[1:] {
		switch a {
		case "--tray":
			tray = true
		case "--wait":
			wait = true
		case "--selftest":
			selftest = true
		}
	}
	beInit()
	if selftest {
		os.Exit(runSelfTest())
	}
	dir := beConfigDir()
	os.MkdirAll(dir, 0o700)
	if f, err := os.OpenFile(filepath.Join(dir, "log.txt"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600); err == nil {
		log.SetOutput(f)
	}
	ok := beSingleInstance()
	for i := 0; !ok && wait && i < 40; i++ { // just updated: the old copy is still closing
		time.Sleep(250 * time.Millisecond)
		ok = beSingleInstance()
	}
	if !ok {
		// Already running: just show the pairing page of the running copy.
		for p := basePort; p < basePort+10; p++ {
			if pingLocal(p) {
				showRunningCopy(p)
				break
			}
		}
		return
	}
	s := NewServer()
	if err := s.Start(); err != nil {
		log.Fatal(err)
	}
	log.Println("listening on", s.port)
	if beAutostartGet() {
		beAutostartSet(true) // keep the startup entry pointing at this copy
	}
	if !s.cfg.FirstRunDone {
		s.mu.Lock()
		s.cfg.FirstRunDone = true
		s.save()
		s.mu.Unlock()
		beAutostartSet(true)
		tray = false
	}
	if !tray && realBackend {
		beOpenUI(s.PairURL())
	}
	runTray(s)
}
