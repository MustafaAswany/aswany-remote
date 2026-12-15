package main

import (
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
)

// Version is injected by the build (-ldflags "-X main.Version=1.N").
var Version = "1.0"

func stubLogDump(w io.Writer, clear bool) {
	dumpStub(w, clear)
}

func main() {
	tray, selftest := false, false
	for _, a := range os.Args[1:] {
		switch a {
		case "--tray":
			tray = true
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
	if !beSingleInstance() {
		// Already running: just show the pairing page of the running copy.
		for p := basePort; p < basePort+10; p++ {
			if pingLocal(p) {
				beOpen(fmt.Sprintf("http://127.0.0.1:%d/local/pair.html", p))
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
	if !s.cfg.FirstRunDone {
		s.mu.Lock()
		s.cfg.FirstRunDone = true
		s.save()
		s.mu.Unlock()
		beAutostartSet(true)
		tray = false
	}
	if !tray && realBackend {
		beOpen(s.PairURL())
	}
	runTray(s)
}
