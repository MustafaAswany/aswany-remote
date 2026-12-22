package main

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime/debug"
	"time"
)

// openLog keeps the log across restarts (so a crash can still be read afterwards) and
// sends Go's own crash report to crash.txt; a windowed program has no console to print it on.
func openLog(dir string) {
	p := filepath.Join(dir, "log.txt")
	if fi, err := os.Stat(p); err == nil && fi.Size() > 256<<10 {
		os.Remove(p + ".old")
		os.Rename(p, p+".old")
	}
	if f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600); err == nil {
		log.SetOutput(f)
	}
	if f, err := os.OpenFile(filepath.Join(dir, "crash.txt"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600); err == nil {
		debug.SetCrashOutput(f, debug.CrashOptions{})
		f.Close() // the runtime keeps its own copy
	}
}

// guard keeps one failing action (a screen that vanished mid-capture, say) from
// taking the whole program down.
func guard(what string) {
	if r := recover(); r != nil {
		log.Printf("recovered in %s: %v\n%s", what, r, debug.Stack())
	}
}

// forever runs a background job and starts it again if it ever fails.
func forever(what string, f func()) {
	for {
		func() {
			defer guard(what)
			f()
		}()
		time.Sleep(2 * time.Second)
	}
}

// writeFileSafe replaces a file in one step, so losing power mid-write cannot wipe it.
func writeFileSafe(p string, b []byte) error {
	tmp := fmt.Sprintf("%s.%d.tmp", p, os.Getpid())
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		os.Remove(tmp)
		return os.WriteFile(p, b, 0o600)
	}
	return nil
}
