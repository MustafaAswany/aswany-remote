//go:build windows

package main

import (
	_ "embed"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

//go:embed icon.ico
var iconICO []byte

var (
	pRegisterClassEx   = user32.NewProc("RegisterClassExW")
	pCreateWindowEx    = user32.NewProc("CreateWindowExW")
	pDefWindowProc     = user32.NewProc("DefWindowProcW")
	pGetMessage        = user32.NewProc("GetMessageW")
	pTranslateMessage  = user32.NewProc("TranslateMessage")
	pDispatchMessage   = user32.NewProc("DispatchMessageW")
	pPostQuitMessage   = user32.NewProc("PostQuitMessage")
	pLoadImage         = user32.NewProc("LoadImageW")
	pCreatePopupMenu   = user32.NewProc("CreatePopupMenu")
	pAppendMenu        = user32.NewProc("AppendMenuW")
	pTrackPopupMenu    = user32.NewProc("TrackPopupMenu")
	pDestroyMenu       = user32.NewProc("DestroyMenu")
	pRegisterWindowMsg = user32.NewProc("RegisterWindowMessageW")
	pGetModuleHandle   = kernel32.NewProc("GetModuleHandleW")
	pShellNotifyIcon   = shell32.NewProc("Shell_NotifyIconW")
)

type wndClassEx struct {
	size       uint32
	style      uint32
	wndProc    uintptr
	clsExtra   int32
	wndExtra   int32
	instance   uintptr
	icon       uintptr
	cursor     uintptr
	background uintptr
	menuName   *uint16
	className  *uint16
	iconSm     uintptr
}

type winMsg struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      point
	private uint32
}

type notifyIconData struct {
	size            uint32
	hwnd            uintptr
	id              uint32
	flags           uint32
	callbackMessage uint32
	icon            uintptr
	tip             [128]uint16
	state           uint32
	stateMask       uint32
	info            [256]uint16
	version         uint32
	infoTitle       [64]uint16
	infoFlags       uint32
	guid            [16]byte
	balloonIcon     uintptr
}

const (
	wmTray       = 0x8000 + 1
	cmdPair      = 1
	cmdAutostart = 2
	cmdFolder    = 3
	cmdUpdate    = 4
	cmdSite      = 5
	cmdKick      = 6
	cmdRestart   = 7
	cmdQuit      = 9
)

var (
	trayHwnd   uintptr
	trayIcon   uintptr
	traySrv    *Server
	taskbarMsg uint32
	trayReady  bool
)

func u16(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }

func copyU16(dst []uint16, s string) {
	u := syscall.StringToUTF16(s)
	if len(u) > len(dst) {
		u = u[:len(dst)]
		u[len(u)-1] = 0
	}
	copy(dst, u)
}

func trayData() *notifyIconData {
	d := &notifyIconData{hwnd: trayHwnd, id: 1}
	d.size = uint32(unsafe.Sizeof(*d))
	return d
}

func trayAdd() {
	d := trayData()
	d.flags = 0x1 | 0x2 | 0x4 // message, icon, tip
	d.callbackMessage = wmTray
	d.icon = trayIcon
	copyU16(d.tip[:], "Aswany Remote")
	pShellNotifyIcon.Call(0, uintptr(unsafe.Pointer(d)))
	trayReady = true
}

func trayRemove() {
	if trayReady {
		pShellNotifyIcon.Call(2, uintptr(unsafe.Pointer(trayData())))
	}
}

func trayNotify(title, msg string) {
	if !trayReady {
		return
	}
	d := trayData()
	d.flags = 0x10
	copyU16(d.info[:], msg)
	copyU16(d.infoTitle[:], title)
	d.infoFlags = 0x1
	pShellNotifyIcon.Call(1, uintptr(unsafe.Pointer(d)))
}

func trayMenu() {
	m, _, _ := pCreatePopupMenu.Call()
	add := func(id uintptr, text string, flags uintptr) {
		pAppendMenu.Call(m, flags, id, uintptr(unsafe.Pointer(u16(text))))
	}
	n := traySrv.authedCount()
	status := "Aswany Remote " + Version + " — شغال"
	if n > 0 {
		status += " (" + itoa(n) + " موبايل متصل)"
	}
	add(0, status, 0x1) // grayed
	pAppendMenu.Call(m, 0x800, 0, 0)
	add(cmdPair, "افتح Aswany Remote", 0)
	if n > 0 {
		add(cmdKick, "اقطع اتصال الموبايل", 0)
	}
	add(cmdFolder, "الملفات اللي جت من الموبايل", 0)
	var chk uintptr
	if beAutostartGet() {
		chk = 0x8
	}
	add(cmdAutostart, "يشتغل مع الويندوز", chk)
	if _, next := traySrv.upd.get(); next > 0 {
		add(cmdUpdate, "ثبّت التحديث الجديد ("+verName(next)+")", 0)
	} else {
		add(cmdUpdate, "شيك على تحديث", 0)
	}
	add(cmdSite, "صفحة التحميل (تطبيق الموبايل)", 0)
	pAppendMenu.Call(m, 0x800, 0, 0)
	add(cmdRestart, "إعادة تشغيل البرنامج", 0)
	add(cmdQuit, "خروج", 0)

	var pt point
	pGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	pSetForegroundWindow.Call(trayHwnd)
	cmd, _, _ := pTrackPopupMenu.Call(m, 0x0100|0x0002, uintptr(pt.x), uintptr(pt.y), 0, trayHwnd, 0)
	pDestroyMenu.Call(m)
	switch cmd {
	case cmdPair:
		beOpenUI(traySrv.PairURL())
	case cmdKick:
		traySrv.kickAll()
	case cmdFolder:
		os.MkdirAll(beDownloadsDir(), 0o755)
		beOpen(beDownloadsDir())
	case cmdAutostart:
		beAutostartSet(chk == 0)
	case cmdSite:
		beOpen(pagesURL)
	case cmdUpdate: // the window shows every step and the result
		go traySrv.upd.install()
		go traySrv.openAt("set")
	case cmdRestart:
		go traySrv.restart("the tray menu", func(err error) {
			if err != nil {
				trayNotify("Aswany Remote", userMsg(err, "معرفش يعيد التشغيل."))
			}
		})
	case cmdQuit:
		pShellNotifyIcon.Call(2, uintptr(unsafe.Pointer(trayData())))
		os.Exit(0)
	}
}

func trayProc(hwnd, msg, wp, lp uintptr) uintptr {
	switch {
	case msg == wmTray:
		switch lp & 0xffff {
		case 0x0205, 0x007B: // right button up / context menu
			trayMenu()
		case 0x0202, 0x0203: // left click or double click: show the window
			go beOpenUI(traySrv.PairURL())
		}
		return 0
	case taskbarMsg != 0 && uint32(msg) == taskbarMsg:
		trayAdd() // explorer restarted
		return 0
	case msg == 0x0002:
		pPostQuitMessage.Call(0)
		return 0
	}
	r, _, _ := pDefWindowProc.Call(hwnd, msg, wp, lp)
	return r
}

func runTray(s *Server) {
	runtime.LockOSThread()
	traySrv = s
	inst, _, _ := pGetModuleHandle.Call(0)
	cls := u16("AswanyRemoteTray")
	wc := wndClassEx{wndProc: syscall.NewCallback(trayProc), instance: inst, className: cls}
	wc.size = uint32(unsafe.Sizeof(wc))
	pRegisterClassEx.Call(uintptr(unsafe.Pointer(&wc)))
	trayHwnd, _, _ = pCreateWindowEx.Call(0, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(u16("AswanyRemoteTrayWnd"))), 0, 0, 0, 0, 0, 0, 0, inst, 0)
	r, _, _ := pRegisterWindowMsg.Call(uintptr(unsafe.Pointer(u16("TaskbarCreated"))))
	taskbarMsg = uint32(r)

	ico := filepath.Join(beConfigDir(), "tray.ico")
	os.WriteFile(ico, iconICO, 0o600)
	trayIcon, _, _ = pLoadImage.Call(0, uintptr(unsafe.Pointer(u16(ico))), 1, 0, 0, 0x0010|0x0040) // LOADFROMFILE | DEFAULTSIZE
	trayAdd()

	var m winMsg
	for {
		r, _, _ := pGetMessage.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) < 0 { // a failed call, not a request to quit
			time.Sleep(200 * time.Millisecond)
			continue
		}
		if r == 0 {
			log.Println("tray: quit message")
			return
		}
		pTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		pDispatchMessage.Call(uintptr(unsafe.Pointer(&m)))
	}
}
