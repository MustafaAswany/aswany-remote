//go:build windows

package main

import (
	"errors"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

// While the window in front belongs to a program running as administrator, Windows ignores every
// click and key a normal program sends, anywhere on the screen. This program stays a normal one on
// purpose (whoever controls it from a phone would otherwise be administrator too), so it tells the
// phone what is going on, offers a way out, and opens Task Manager with normal rights.

// integrity returns how privileged a process is (0x2000 normal, 0x3000 administrator). A process
// that does not even let itself be asked counts as administrator.
func integrity(pid uint32) uint32 {
	h, err := syscall.OpenProcess(0x1000, false, pid) // PROCESS_QUERY_LIMITED_INFORMATION
	if err != nil {
		if err == syscall.ERROR_ACCESS_DENIED {
			return 0x3000
		}
		return 0
	}
	defer syscall.CloseHandle(h)
	var t syscall.Token
	if err := syscall.OpenProcessToken(h, syscall.TOKEN_QUERY, &t); err != nil {
		if err == syscall.ERROR_ACCESS_DENIED {
			return 0x3000
		}
		return 0
	}
	defer t.Close()
	return tokenLevel(t)
}

func tokenLevel(t syscall.Token) uint32 {
	var buf [128]byte
	var n uint32
	if syscall.GetTokenInformation(t, 25, &buf[0], uint32(len(buf)), &n) != nil { // TokenIntegrityLevel
		return 0
	}
	sid := *(**[16]byte)(unsafe.Pointer(&buf[0])) // a one-part SID: 8 bytes, then the level
	return *(*uint32)(unsafe.Pointer(&sid[8]))
}

var ownLevel = sync.OnceValue(func() uint32 {
	n := tokenLevel(syscall.Token(^uintptr(3))) // GetCurrentProcessToken
	log.Printf("running with rights 0x%x", n)
	if n == 0 {
		n = 0x3000 // unknown: better no warning than a wrong one
	}
	return n
})

func above(h uintptr) bool {
	var pid uint32
	pGetWindowThreadPID.Call(h, uintptr(unsafe.Pointer(&pid)))
	return pid != 0 && integrity(pid) > ownLevel()
}

// beBlocked reports whether Windows is ignoring our clicks and keys right now.
func beBlocked() bool {
	h, _, _ := pGetForegroundWindow.Call()
	return h != 0 && above(h)
}

// beUnblock brings a normal window to the front, which gives the mouse and keyboard back.
func beUnblock(ui string) bool {
	free := func(step string) bool {
		for i := 0; i < 8; i++ {
			time.Sleep(200 * time.Millisecond)
			if !beBlocked() {
				log.Println("way out of an administrator window:", step)
				return true
			}
		}
		return false
	}
	if !beBlocked() {
		return true
	}
	beOpenUI(ui)
	if free("own window") {
		return true
	}
	if h, _, _ := pFindWindow.Call(uintptr(unsafe.Pointer(u16("Chrome_WidgetWin_1"))), uintptr(unsafe.Pointer(u16("Aswany Remote")))); h != 0 {
		pShowWindow.Call(h, 6)
		time.Sleep(150 * time.Millisecond)
		pShowWindow.Call(h, 9)
		if free("own window, minimized and back") {
			return true
		}
	}
	if h, _, _ := pFindWindow.Call(uintptr(unsafe.Pointer(u16("Shell_TrayWnd"))), 0); h != 0 {
		pPostMessage.Call(h, 0x0111, 419, 0) // the taskbar's own "show the desktop"
		if free("desktop") {
			return true
		}
	}
	log.Println("no way out of the administrator window in front")
	return false
}

// beTaskManager opens Task Manager without administrator rights, so the phone can use it.
func beTaskManager() error {
	find := func() uintptr {
		h, _, _ := pFindWindow.Call(uintptr(unsafe.Pointer(u16("TaskManagerWindow"))), 0)
		return h
	}
	if h := find(); h != 0 {
		if above(h) { // showing it would take the mouse away
			return userError{"مدير المهام مفتوح على الكمبيوتر كأدمن، والماوس مش هيشتغل جواه. اقفله من عند الكمبيوتر مرة، وبعدها افتحه من هنا.", errors.New("open as administrator")}
		}
		beFocus(uint64(h))
		return nil
	}
	bad := func(err error) error {
		return userError{"معرفش يفتح مدير المهام بصلاحيات عادية.", err}
	}
	const layer = "__COMPAT_LAYER"
	old, had := os.LookupEnv(layer)
	os.Setenv(layer, "RunAsInvoker")
	c := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "Taskmgr.exe"))
	err := c.Start() // refused, rather than opened as administrator, if Windows does not go along
	if had {
		os.Setenv(layer, old)
	} else {
		os.Unsetenv(layer)
	}
	if err != nil {
		return bad(err)
	}
	go c.Wait()
	for i := 0; i < 25; i++ {
		time.Sleep(200 * time.Millisecond)
		if h := find(); h != 0 {
			log.Println("task manager opened, as administrator:", above(h))
			if !above(h) {
				beFocus(uint64(h))
			}
			return nil
		}
	}
	return bad(errors.New("no window"))
}
