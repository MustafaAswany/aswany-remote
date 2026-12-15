//go:build darwin

package main

/*
#include <stdlib.h>
#include "mac_darwin.h"
*/
import "C"

import (
	_ "embed"
	"os"
	"runtime"
	"unsafe"
)

//go:embed tray-mac.png
var trayPNG []byte

var traySrv *Server

// The menu bar needs the process's main thread: keep the main goroutine on it.
func init() { runtime.LockOSThread() }

func runTray(s *Server) {
	traySrv = s
	C.mac_tray_run(unsafe.Pointer(&trayPNG[0]), C.int(len(trayPNG)))
}

//export goTrayStatus
func goTrayStatus() *C.char {
	t := "Aswany Remote " + Version + " — شغال"
	if traySrv != nil {
		if n := traySrv.authedCount(); n > 0 {
			t += " (" + itoa(n) + " موبايل متصل)"
		}
	}
	return C.CString(t)
}

//export goTrayFlags
func goTrayFlags() C.int {
	f := 0
	if traySrv != nil {
		traySrv.mu.Lock()
		if traySrv.updBuild > 0 {
			f |= 1
		}
		traySrv.mu.Unlock()
	}
	if beAutostartGet() {
		f |= 2
	}
	if !bePerm()["ax"] {
		f |= 4
	}
	return C.int(f)
}

//export goShowUI
func goShowUI() {
	if traySrv != nil {
		go beOpenUI(traySrv.PairURL())
	}
}

//export goTrayClick
func goTrayClick(tag C.int) {
	t := int(tag)
	go func() {
		switch t {
		case 1:
			beOpenUI(traySrv.PairURL())
		case 2:
			beAutostartSet(!beAutostartGet())
		case 3:
			os.MkdirAll(beDownloadsDir(), 0o755)
			beOpen(beDownloadsDir())
		case 4:
			trayNotify("Aswany Remote", "بينزّل التحديث...")
			if beSelfUpdate() != nil {
				beOpen(pagesURL)
			}
		case 8:
			traySrv.checkUpdate()
			if traySrv.updBuild > 0 {
				trayNotify("Aswany Remote", "في نسخة جديدة — بينزّلها ويثبتها دلوقتي...")
				if beSelfUpdate() != nil {
					beOpen(pagesURL)
				}
			} else {
				trayNotify("Aswany Remote", "عندك آخر نسخة ("+Version+")")
			}
		case 5:
			beOpen(pagesURL)
		case 6:
			beOpenPerm("ax")
		case 9:
			os.Exit(0)
		}
	}()
}
