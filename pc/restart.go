package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"time"
)

// restarting is set once a fresh copy is on its way, so a double tap does not start two.
// closing is set when this copy stops taking phones: they should wait for the fresh one.
var restarting, closing atomic.Bool

// restart opens a fresh copy of the program and closes this one. The person asking may be far from
// the computer, so this copy only closes after the program on disk proved that it runs and the
// fresh copy was started; until then any problem is reported through tell and nothing changes.
func (s *Server) restart(who string, tell func(error)) {
	defer guard("restart")
	if s.upd.busy.Load() {
		tell(userError{"البرنامج بيتحدّث دلوقتي، وهيقفل ويفتح لوحده.", errors.New("update in progress")})
		return
	}
	if !restarting.CompareAndSwap(false, true) {
		return // already on it
	}
	fail := func(err error) {
		restarting.Store(false)
		log.Println("restart asked by", who, "failed:", err)
		tell(userError{"معرفش يعيد التشغيل، والبرنامج لسه شغال زي ما هو.", err})
	}
	exe, err := os.Executable()
	if err != nil {
		fail(err)
		return
	}
	ctx, stop := context.WithTimeout(context.Background(), 15*time.Second)
	out, err := exec.CommandContext(ctx, exe, "--version").Output()
	stop()
	if err != nil || strings.TrimSpace(string(out)) == "" {
		fail(fmt.Errorf("the program on disk does not run: %v", err))
		return
	}
	if err := beRestart(exe); err != nil {
		fail(err)
		return
	}
	log.Println("restart asked by", who+": new copy started, closing this one")
	tell(nil)
	time.Sleep(300 * time.Millisecond) // let the answer reach the phone
	closing.Store(true)
	s.mu.Lock()
	for c := range s.clients { // closing a line also lets go of the keys and buttons it was holding
		c.ws.Close()
	}
	s.mu.Unlock()
	time.Sleep(200 * time.Millisecond)
	trayRemove()
	os.Exit(0)
}
