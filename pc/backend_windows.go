//go:build windows

package main

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")
	dwmapi   = syscall.NewLazyDLL("dwmapi.dll")
	powrprof = syscall.NewLazyDLL("powrprof.dll")

	pSendInput           = user32.NewProc("SendInput")
	pMapVirtualKey       = user32.NewProc("MapVirtualKeyW")
	pVkKeyScanEx         = user32.NewProc("VkKeyScanExW")
	pGetKeyboardLayout   = user32.NewProc("GetKeyboardLayout")
	pGetCursorPos        = user32.NewProc("GetCursorPos")
	pSetCursorPos        = user32.NewProc("SetCursorPos")
	pMonitorFromPoint    = user32.NewProc("MonitorFromPoint")
	pGetMonitorInfo      = user32.NewProc("GetMonitorInfoW")
	pGetDC               = user32.NewProc("GetDC")
	pReleaseDC           = user32.NewProc("ReleaseDC")
	pOpenClipboard       = user32.NewProc("OpenClipboard")
	pCloseClipboard      = user32.NewProc("CloseClipboard")
	pEmptyClipboard      = user32.NewProc("EmptyClipboard")
	pGetClipboardData    = user32.NewProc("GetClipboardData")
	pSetClipboardData    = user32.NewProc("SetClipboardData")
	pGetForegroundWindow = user32.NewProc("GetForegroundWindow")
	pSetForegroundWindow = user32.NewProc("SetForegroundWindow")
	pGetWindowText       = user32.NewProc("GetWindowTextW")
	pGetWindowThreadPID  = user32.NewProc("GetWindowThreadProcessId")
	pEnumWindows         = user32.NewProc("EnumWindows")
	pIsWindowVisible     = user32.NewProc("IsWindowVisible")
	pIsIconic            = user32.NewProc("IsIconic")
	pShowWindow          = user32.NewProc("ShowWindow")
	pGetWindow           = user32.NewProc("GetWindow")
	pGetWindowLongPtr    = user32.NewProc("GetWindowLongPtrW")
	pPostMessage         = user32.NewProc("PostMessageW")
	pLockWorkStation     = user32.NewProc("LockWorkStation")
	pClipSeq             = user32.NewProc("GetClipboardSequenceNumber")
	pFindWindow          = user32.NewProc("FindWindowW")
	pEnumDisplayMonitors = user32.NewProc("EnumDisplayMonitors")
	pSetDpiCtx           = user32.NewProc("SetProcessDpiAwarenessContext")
	pSetDPIAware         = user32.NewProc("SetProcessDPIAware")

	pGlobalAlloc     = kernel32.NewProc("GlobalAlloc")
	pGlobalLock      = kernel32.NewProc("GlobalLock")
	pGlobalUnlock    = kernel32.NewProc("GlobalUnlock")
	pOpenProcess     = kernel32.NewProc("OpenProcess")
	pCloseHandle     = kernel32.NewProc("CloseHandle")
	pQueryImageName  = kernel32.NewProc("QueryFullProcessImageNameW")
	pGetSystemTimes  = kernel32.NewProc("GetSystemTimes")
	pGlobalMemStatus = kernel32.NewProc("GlobalMemoryStatusEx")
	pGetPowerStatus  = kernel32.NewProc("GetSystemPowerStatus")
	pCreateMutex     = kernel32.NewProc("CreateMutexW")

	pCreateCompatibleDC     = gdi32.NewProc("CreateCompatibleDC")
	pCreateCompatibleBitmap = gdi32.NewProc("CreateCompatibleBitmap")
	pSelectObject           = gdi32.NewProc("SelectObject")
	pDeleteObject           = gdi32.NewProc("DeleteObject")
	pDeleteDC               = gdi32.NewProc("DeleteDC")
	pStretchBlt             = gdi32.NewProc("StretchBlt")
	pSetStretchBltMode      = gdi32.NewProc("SetStretchBltMode")
	pGetDIBits              = gdi32.NewProc("GetDIBits")

	pShellExecute = shell32.NewProc("ShellExecuteW")
	pDwmGetAttr   = dwmapi.NewProc("DwmGetWindowAttribute")
	pSetSuspend   = powrprof.NewProc("SetSuspendState")
)

type mouseInput struct {
	typ   uint32
	_     uint32
	dx    int32
	dy    int32
	data  uint32
	flags uint32
	time  uint32
	_     uint32
	extra uintptr
}

type keyInput struct {
	typ   uint32
	_     uint32
	vk    uint16
	scan  uint16
	flags uint32
	time  uint32
	_     uint32
	extra uintptr
	_     [8]byte
}

type point struct{ x, y int32 }
type rect struct{ l, t, r, b int32 }
type monitorInfo struct {
	size    uint32
	monitor rect
	work    rect
	flags   uint32
}

const realBackend = true

func beInit() {
	if exe, err := os.Executable(); err == nil {
		os.Remove(exe + ".old")
	}
	if pSetDpiCtx.Find() == nil {
		r, _, _ := pSetDpiCtx.Call(^uintptr(3)) // PER_MONITOR_AWARE_V2
		if r != 0 {
			return
		}
	}
	if pSetDPIAware.Find() == nil {
		pSetDPIAware.Call()
	}
}

func sendMouse(flags uint32, dx, dy int32, data int32) {
	in := mouseInput{typ: 0, dx: dx, dy: dy, data: uint32(data), flags: flags}
	pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
}

func beMove(dx, dy int) { sendMouse(0x0001, int32(dx), int32(dy), 0) }

func curMonitor() rect {
	var pt point
	pGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	packed := uintptr(uint32(pt.x)) | uintptr(uint32(pt.y))<<32
	h, _, _ := pMonitorFromPoint.Call(packed, 2)
	mi := monitorInfo{size: 40}
	r, _, _ := pGetMonitorInfo.Call(h, uintptr(unsafe.Pointer(&mi)))
	if r == 0 || mi.monitor.r <= mi.monitor.l {
		return rect{0, 0, 1920, 1080}
	}
	return mi.monitor
}

var lastMon rect
var lastMonMu sync.Mutex

func monitorExists(m rect) bool {
	for _, r := range monitorList() {
		if r == m {
			return true
		}
	}
	return false
}

// beStayAwake resets the idle timer that would put the PC to sleep.
func beStayAwake() {
	kernel32.NewProc("SetThreadExecutionState").Call(0x00000001) // ES_SYSTEM_REQUIRED
}

func beMoveAbs(nx, ny float64) {
	lastMonMu.Lock()
	m := lastMon
	lastMonMu.Unlock()
	if !monitorExists(m) { // nothing captured yet, or that screen was unplugged
		m = curMonitor()
	}
	x := int32(float64(m.l) + nx*float64(m.r-m.l))
	y := int32(float64(m.t) + ny*float64(m.b-m.t))
	pSetCursorPos.Call(uintptr(x), uintptr(y))
}

func beCursor() (int, int) {
	var pt point
	pGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	return int(pt.x), int(pt.y)
}

func beButton(b int, down bool) {
	var f uint32
	switch b {
	case 0:
		f = 0x0002
	case 1:
		f = 0x0008
	default:
		f = 0x0020
	}
	if !down {
		f <<= 1
	}
	sendMouse(f, 0, 0, 0)
}

func beWheel(dx, dy int) {
	if dy != 0 {
		sendMouse(0x0800, 0, 0, int32(dy))
	}
	if dx != 0 {
		sendMouse(0x1000, 0, 0, int32(dx))
	}
}

func beKey(name string, down bool) bool {
	k, ok := vkTable[name]
	if !ok {
		return false
	}
	scan, _, _ := pMapVirtualKey.Call(uintptr(k.vk), 0)
	in := keyInput{typ: 1, vk: k.vk, scan: uint16(scan)}
	if k.ext {
		in.flags |= 0x0001
	}
	if !down {
		in.flags |= 0x0002
	}
	pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
	return true
}

// beGameKey presses a key by its hardware scan code. Games that read the keyboard
// through DirectInput / raw input (Euro Truck and most racing games) only see these.
func beGameKey(name string, down bool) bool {
	k, ok := vkTable[name]
	if !ok {
		return false
	}
	scan, _, _ := pMapVirtualKey.Call(uintptr(k.vk), 0)
	if scan == 0 {
		return beKey(name, down)
	}
	in := keyInput{typ: 1, scan: uint16(scan), flags: 0x0008}
	if k.ext {
		in.flags |= 0x0001
	}
	if !down {
		in.flags |= 0x0002
	}
	pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
	return true
}

// beCharDown presses the key that types r in the window in front, whatever keyboard language it
// uses, and returns how to let go of it. Shortcuts like V or a held space need a real key; a
// character that language does not have is typed as text.
func beCharDown(r rune) func() {
	h, _, _ := pGetForegroundWindow.Call()
	tid, _, _ := pGetWindowThreadPID.Call(h, 0)
	hkl, _, _ := pGetKeyboardLayout.Call(tid)
	k := int16(-1)
	if r <= 0xFFFF {
		v, _, _ := pVkKeyScanEx.Call(uintptr(r), hkl)
		k = int16(v)
	}
	if k == -1 || k>>8&^1 != 0 { // not on this keyboard, or needs Ctrl+Alt
		beText(string(r))
		return nil
	}
	press := func(vk uint16, flags uint32) {
		scan, _, _ := pMapVirtualKey.Call(uintptr(vk), 0)
		in := keyInput{typ: 1, vk: vk, scan: uint16(scan), flags: flags}
		pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
	}
	vk := uint16(k & 0xFF)
	if k>>8&1 != 0 { // a capital or a symbol: typed at once, so Shift never stays down
		press(0x10, 0)
		press(vk, 0)
		press(vk, 2)
		press(0x10, 2)
		return nil
	}
	press(vk, 0)
	return func() { press(vk, 2) }
}

func beText(s string) {
	for _, r := range s {
		switch r {
		case '\n':
			beKey("enter", true)
			beKey("enter", false)
			continue
		case '\r':
			continue
		case '\t':
			beKey("tab", true)
			beKey("tab", false)
			continue
		}
		for _, u := range syscall.StringToUTF16(string(r)) {
			if u == 0 {
				continue
			}
			in := keyInput{typ: 1, scan: u, flags: 0x0004}
			pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
			in.flags = 0x0004 | 0x0002
			pSendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
		}
	}
}

func openClip() bool {
	for i := 0; i < 10; i++ {
		r, _, _ := pOpenClipboard.Call(0)
		if r != 0 {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

func beClipGet() string {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if !openClip() {
		return ""
	}
	defer pCloseClipboard.Call()
	h, _, _ := pGetClipboardData.Call(13)
	if h == 0 {
		return ""
	}
	p, _, _ := pGlobalLock.Call(h)
	if p == 0 {
		return ""
	}
	defer pGlobalUnlock.Call(h)
	var u []uint16
	for i := 0; i < 1<<20; i++ {
		c := *(*uint16)(unsafe.Pointer(p + uintptr(i)*2))
		if c == 0 {
			break
		}
		u = append(u, c)
	}
	return syscall.UTF16ToString(u)
}

func beClipSet(s string) bool {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	u := syscall.StringToUTF16(strings.ReplaceAll(s, "\x00", ""))
	if !openClip() {
		return false
	}
	defer pCloseClipboard.Call()
	pEmptyClipboard.Call()
	h, _, _ := pGlobalAlloc.Call(0x0002, uintptr(len(u)*2))
	if h == 0 {
		return false
	}
	p, _, _ := pGlobalLock.Call(h)
	if p == 0 {
		return false
	}
	for i, c := range u {
		*(*uint16)(unsafe.Pointer(p + uintptr(i)*2)) = c
	}
	pGlobalUnlock.Call(h)
	r, _, _ := pSetClipboardData.Call(13, h)
	return r != 0
}

type bitmapInfoHeader struct {
	size          uint32
	width         int32
	height        int32
	planes        uint16
	bitCount      uint16
	compression   uint32
	sizeImage     uint32
	xPelsPerMeter int32
	yPelsPerMeter int32
	clrUsed       uint32
	clrImportant  uint32
}

var shotMu sync.Mutex

var (
	monEnumMu sync.Mutex
	monEnum   []rect
	monCb     = syscall.NewCallback(func(h, hdc, lprc, lp uintptr) uintptr {
		monEnum = append(monEnum, *(*rect)(unsafe.Pointer(lprc)))
		return 1
	})
)

func monitorList() []rect {
	monEnumMu.Lock()
	defer monEnumMu.Unlock()
	monEnum = nil
	pEnumDisplayMonitors.Call(0, 0, monCb, 0)
	out := append([]rect(nil), monEnum...)
	sort.Slice(out, func(i, j int) bool { return out[i].l < out[j].l || (out[i].l == out[j].l && out[i].t < out[j].t) })
	return out
}

// beShot captures one monitor: mon 0 follows the mouse, 1..n picks a screen.
func beShot(maxW, q, mon int) ([]byte, ShotInfo, error) {
	shotMu.Lock()
	defer shotMu.Unlock()
	var info ShotInfo
	list := monitorList()
	var m rect
	if mon >= 1 && mon <= len(list) {
		m = list[mon-1]
	} else {
		m = curMonitor()
	}
	info.Count = len(list)
	for i, r := range list {
		if r == m {
			info.Mon = i + 1
		}
	}
	lastMonMu.Lock()
	lastMon = m
	lastMonMu.Unlock()
	sw, sh := int(m.r-m.l), int(m.b-m.t)
	if sw < 16 || sh < 16 { // the screens are being switched right now
		return nil, info, errors.New("screen is changing")
	}
	if maxW < 160 {
		maxW = 160
	}
	tw := sw
	if tw > maxW {
		tw = maxW
	}
	th := sh * tw / sw
	cx, cy := beCursor()
	info.SW, info.SH, info.CX, info.CY, info.W, info.H = sw, sh, cx-int(m.l), cy-int(m.t), tw, th

	hdc, _, _ := pGetDC.Call(0)
	if hdc == 0 {
		return nil, info, errors.New("GetDC failed")
	}
	defer pReleaseDC.Call(0, hdc)
	mem, _, _ := pCreateCompatibleDC.Call(hdc)
	bmp, _, _ := pCreateCompatibleBitmap.Call(hdc, uintptr(tw), uintptr(th))
	if mem == 0 || bmp == 0 {
		return nil, info, errors.New("bitmap failed")
	}
	defer pDeleteDC.Call(mem)
	defer pDeleteObject.Call(bmp)
	old, _, _ := pSelectObject.Call(mem, bmp)
	pSetStretchBltMode.Call(mem, 4)
	r, _, _ := pStretchBlt.Call(mem, 0, 0, uintptr(tw), uintptr(th), hdc, uintptr(m.l), uintptr(m.t), uintptr(sw), uintptr(sh), 0x00CC0020|0x40000000) // SRCCOPY | CAPTUREBLT
	pSelectObject.Call(mem, old)
	if r == 0 {
		return nil, info, errors.New("StretchBlt failed")
	}
	bi := bitmapInfoHeader{size: 40, width: int32(tw), height: -int32(th), planes: 1, bitCount: 32}
	buf := make([]byte, tw*th*4)
	n, _, _ := pGetDIBits.Call(hdc, bmp, 0, uintptr(th), uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bi)), 0)
	if n == 0 {
		return nil, info, errors.New("GetDIBits failed")
	}
	for i := 0; i < len(buf); i += 4 {
		buf[i], buf[i+2] = buf[i+2], buf[i]
		buf[i+3] = 255
	}
	img := &image.RGBA{Pix: buf, Stride: tw * 4, Rect: image.Rect(0, 0, tw, th)}
	var out bytes.Buffer
	if q < 20 || q > 95 {
		q = 60
	}
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: q}); err != nil {
		return nil, info, err
	}
	return out.Bytes(), info, nil
}

func winTitle(h uintptr) string {
	buf := make([]uint16, 300)
	n, _, _ := pGetWindowText.Call(h, uintptr(unsafe.Pointer(&buf[0])), 300)
	return syscall.UTF16ToString(buf[:n])
}

func winExe(h uintptr) string {
	var pid uint32
	pGetWindowThreadPID.Call(h, uintptr(unsafe.Pointer(&pid)))
	if pid == 0 {
		return ""
	}
	hp, _, _ := pOpenProcess.Call(0x1000, 0, uintptr(pid))
	if hp == 0 {
		return ""
	}
	defer pCloseHandle.Call(hp)
	buf := make([]uint16, 520)
	size := uint32(len(buf))
	r, _, _ := pQueryImageName.Call(hp, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)))
	if r == 0 {
		return ""
	}
	return strings.ToLower(filepath.Base(syscall.UTF16ToString(buf[:size])))
}

func beActive() (string, string) {
	h, _, _ := pGetForegroundWindow.Call()
	if h == 0 {
		return "", ""
	}
	return winExe(h), winTitle(h)
}

var (
	enumMu   sync.Mutex
	enumList []WinInfo
	enumCb   = syscall.NewCallback(func(h, l uintptr) uintptr {
		if v, _, _ := pIsWindowVisible.Call(h); v == 0 {
			return 1
		}
		if o, _, _ := pGetWindow.Call(h, 4); o != 0 {
			return 1
		}
		ex, _, _ := pGetWindowLongPtr.Call(h, ^uintptr(19)) // GWL_EXSTYLE = -20
		if ex&0x80 != 0 {
			return 1
		}
		var cloaked uint32
		pDwmGetAttr.Call(h, 14, uintptr(unsafe.Pointer(&cloaked)), 4)
		if cloaked != 0 {
			return 1
		}
		t := winTitle(h)
		if t == "" || t == "Program Manager" {
			return 1
		}
		enumList = append(enumList, WinInfo{H: uint64(h), Title: t, Exe: winExe(h)})
		return 1
	})
)

func beWindows() []WinInfo {
	enumMu.Lock()
	defer enumMu.Unlock()
	enumList = nil
	pEnumWindows.Call(enumCb, 0)
	return enumList
}

func beFocus(h uint64) {
	hw := uintptr(h)
	if ic, _, _ := pIsIconic.Call(hw); ic != 0 {
		pShowWindow.Call(hw, 9)
	}
	// Alt tap lets a background process take the foreground.
	beKey("alt", true)
	beKey("alt", false)
	pSetForegroundWindow.Call(hw)
}

func beWinOp(h uint64, op string) {
	hw := uintptr(h)
	switch op {
	case "close":
		pPostMessage.Call(hw, 0x0010, 0, 0)
	case "min":
		pShowWindow.Call(hw, 6)
	case "max":
		pShowWindow.Call(hw, 3)
	}
}

func hiddenCmd(name string, args ...string) *exec.Cmd {
	c := exec.Command(name, args...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return c
}

func bePower(op string, after int) error {
	if after < 0 {
		after = 0
	}
	switch op {
	case "lock":
		pLockWorkStation.Call()
	case "sleep":
		go pSetSuspend.Call(0, 0, 0)
	case "screenoff":
		pPostMessage.Call(0xFFFF, 0x0112, 0xF170, 2)
	case "off":
		return hiddenCmd("shutdown", "/s", "/t", itoa(after)).Run()
	case "restart":
		return hiddenCmd("shutdown", "/r", "/t", itoa(after)).Run()
	case "cancel":
		return hiddenCmd("shutdown", "/a").Run()
	default:
		return errors.New("unknown op")
	}
	return nil
}

func beReveal(p string) {
	c := exec.Command("explorer.exe")
	c.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + p + `"`}
	c.Start()
}

// beOpenUI shows the app window (Edge app mode), or brings it to the front if it is open.
func beOpenUI(u string) {
	if h, _, _ := pFindWindow.Call(uintptr(unsafe.Pointer(u16("Chrome_WidgetWin_1"))), uintptr(unsafe.Pointer(u16("Aswany Remote")))); h != 0 {
		if ic, _, _ := pIsIconic.Call(h); ic != 0 {
			pShowWindow.Call(h, 9)
		}
		beKey("alt", true)
		beKey("alt", false)
		pSetForegroundWindow.Call(h)
		return
	}
	edgeWindow(u, "1120,860")
}

// beOpenControl opens another computer's screen in a window of its own.
func beOpenControl(u, _ string) { edgeWindow(u, "1440,940") }

func edgeWindow(u, size string) {
	var edge string
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
		p := filepath.Join(base, `Microsoft\Edge\Application\msedge.exe`)
		if base != "" {
			if _, err := os.Stat(p); err == nil {
				edge = p
				break
			}
		}
	}
	if edge == "" {
		beOpen(u)
		return
	}
	prof := filepath.Join(beConfigDir(), "ui")
	err := exec.Command(edge, "--app="+u, "--user-data-dir="+prof, "--window-size="+size,
		"--no-first-run", "--no-default-browser-check", "--disable-features=Translate").Start()
	if err != nil {
		beOpen(u)
	}
}

func beOpen(target string) error {
	t, _ := syscall.UTF16PtrFromString(target)
	o, _ := syscall.UTF16PtrFromString("open")
	r, _, _ := pShellExecute.Call(0, uintptr(unsafe.Pointer(o)), uintptr(unsafe.Pointer(t)), 0, 0, 1)
	if r <= 32 {
		return errors.New("open failed")
	}
	return nil
}

type filetime struct{ lo, hi uint32 }

func (f filetime) v() uint64 { return uint64(f.hi)<<32 | uint64(f.lo) }

var cpuPrevIdle, cpuPrevTotal uint64
var cpuMu sync.Mutex

func beStats() Stats {
	s := Stats{Batt: -1}
	var idle, kern, user filetime
	r, _, _ := pGetSystemTimes.Call(uintptr(unsafe.Pointer(&idle)), uintptr(unsafe.Pointer(&kern)), uintptr(unsafe.Pointer(&user)))
	if r != 0 {
		cpuMu.Lock()
		total := kern.v() + user.v()
		dt, di := total-cpuPrevTotal, idle.v()-cpuPrevIdle
		if cpuPrevTotal != 0 && dt > 0 && di <= dt {
			s.CPU = int((dt - di) * 100 / dt)
		}
		cpuPrevTotal, cpuPrevIdle = total, idle.v()
		cpuMu.Unlock()
	}
	var ms struct {
		length uint32
		load   uint32
		rest   [7]uint64
	}
	ms.length = uint32(unsafe.Sizeof(ms))
	if r, _, _ := pGlobalMemStatus.Call(uintptr(unsafe.Pointer(&ms))); r != 0 {
		s.RAM = int(ms.load)
	}
	var ps struct {
		ac, flag, pct, sys byte
		life, full         uint32
	}
	if r, _, _ := pGetPowerStatus.Call(uintptr(unsafe.Pointer(&ps))); r != 0 {
		if ps.flag&128 == 0 && ps.pct <= 100 {
			s.Batt = int(ps.pct)
		}
		if ps.ac == 1 {
			s.AC = 1
		}
	}
	return s
}

func beApps() []AppLink {
	var out []AppLink
	seen := map[string]bool{}
	roots := []string{
		filepath.Join(os.Getenv("APPDATA"), `Microsoft\Windows\Start Menu\Programs`),
		filepath.Join(os.Getenv("ProgramData"), `Microsoft\Windows\Start Menu\Programs`),
	}
	for _, root := range roots {
		filepath.Walk(root, func(p string, fi os.FileInfo, err error) error {
			if err != nil || fi.IsDir() || !strings.EqualFold(filepath.Ext(p), ".lnk") {
				return nil
			}
			name := strings.TrimSuffix(fi.Name(), filepath.Ext(fi.Name()))
			low := strings.ToLower(name)
			if seen[low] || strings.Contains(low, "uninstall") || strings.Contains(low, "readme") || strings.Contains(low, "help") {
				return nil
			}
			seen[low] = true
			out = append(out, AppLink{Name: name, Path: p})
			return nil
		})
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out
}

func beDownloadsDir() string {
	return filepath.Join(os.Getenv("USERPROFILE"), "Downloads", "Aswany Remote")
}

func beConfigDir() string {
	return filepath.Join(os.Getenv("APPDATA"), "AswanyRemote")
}

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

func beAutostartGet() bool {
	return hiddenCmd("reg", "query", runKey, "/v", "AswanyRemote").Run() == nil
}

func beAutostartSet(on bool) {
	if on {
		exe, err := os.Executable()
		if err != nil {
			return
		}
		hiddenCmd("reg", "add", runKey, "/v", "AswanyRemote", "/t", "REG_SZ", "/d", `"`+exe+`" --tray`, "/f").Run()
	} else {
		hiddenCmd("reg", "delete", runKey, "/v", "AswanyRemote", "/f").Run()
	}
}

// beSingleInstance returns false when another copy is already running.
func beSingleInstance() bool {
	n, _ := syscall.UTF16PtrFromString("AswanyRemoteSingleInstance")
	h, _, err := pCreateMutex.Call(0, 0, uintptr(unsafe.Pointer(n)))
	if en, ok := err.(syscall.Errno); ok && en == 183 {
		pCloseHandle.Call(h)
		return false
	}
	return true
}

var pasteKeys = []string{"ctrl", "v"}

func beZoom(d int) {
	beKey("ctrl", true)
	beWheel(0, d*120)
	beKey("ctrl", false)
}

func bePerm() map[string]bool { return map[string]bool{} }
func beOpenPerm(string)       {}

func beAutoUpdateOK() bool { return true }

func beClipSeq() uint32 {
	r, _, _ := pClipSeq.Call()
	return uint32(r)
}

// bePauseMedia pauses (or resumes) whatever is playing, without toggling.
func bePauseMedia(on bool) {
	cmd := uintptr(46) // APPCOMMAND_MEDIA_PLAY
	if on {
		cmd = 47 // APPCOMMAND_MEDIA_PAUSE
	}
	h, _, _ := pFindWindow.Call(uintptr(unsafe.Pointer(u16("Shell_TrayWnd"))), 0)
	if h != 0 {
		pPostMessage.Call(h, 0x0319, 0, cmd<<16)
	}
}

func looksLikeExe(p string) bool {
	f, err := os.Open(p)
	if err != nil {
		return false
	}
	defer f.Close()
	b := make([]byte, 2)
	f.Read(b)
	fi, _ := f.Stat()
	return string(b) == "MZ" && fi != nil && fi.Size() > 1<<20
}

// beApplyUpdate downloads the new exe next to this one, makes sure it runs and really is the
// new version, swaps the two and restarts. If the folder is not writable the full installer is
// used, which needs the person to accept the Windows prompt.
func beApplyUpdate(to int, prog func(got, size int64), step func(string)) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	dir := filepath.Dir(exe)
	tmp, old := filepath.Join(dir, "AswanyRemote.new.exe"), exe+".old"
	if f, err := os.Create(tmp); err != nil {
		log.Println("update: folder not writable, using the installer:", err)
		return installerUpdate(to, prog, step)
	} else {
		f.Close()
	}
	defer os.Remove(tmp)
	if err := download(pagesURL+"AswanyRemote.exe?v="+itoa(to), tmp, prog); err != nil {
		return err
	}
	if !looksLikeExe(tmp) {
		return userError{"الملف اللي نزل مش سليم. جرّب تاني.", errors.New("not an exe")}
	}
	out, err := hiddenCmd(tmp, "--version").Output()
	if err != nil {
		return userError{"ويندوز منع النسخة الجديدة من التشغيل. ممكن يكون الأنتي فايرس. نزّلها من صفحة التحميل.", err}
	}
	if got := strings.TrimSpace(string(out)); got != verName(to) {
		return userError{"الموقع لسه بيوزّع النسخة القديمة. جرّب بعد حوالي 10 دقايق.", errors.New("downloaded " + got + ", wanted " + verName(to))}
	}
	step("installing")
	time.Sleep(1500 * time.Millisecond) // let the window show it
	os.Remove(old)
	if _, err := os.Stat(old); err == nil {
		os.Rename(old, old+"."+itoa(int(time.Now().Unix())))
	}
	if err := os.Rename(exe, old); err != nil {
		log.Println("update: cannot move the old exe, using the installer:", err)
		return installerUpdate(to, prog, step)
	}
	if err := os.Rename(tmp, exe); err != nil {
		os.Rename(old, exe)
		return err
	}
	if err := exec.Command(exe, "--tray", "--wait").Start(); err != nil {
		os.Remove(exe)
		os.Rename(old, exe)
		return userError{"النسخة الجديدة ماردتش تفتح، فرجّعت القديمة.", err}
	}
	log.Println("update: new copy started, closing this one")
	trayRemove()
	os.Exit(0)
	return nil
}

// beRestart starts another copy that waits for this one to close.
func beRestart(exe string) error { return exec.Command(exe, "--tray", "--wait").Start() }

func installerUpdate(to int, prog func(got, size int64), step func(string)) error {
	p := filepath.Join(os.TempDir(), "AswanyRemote-Setup.exe")
	if err := download(pagesURL+"AswanyRemote-Setup.exe?v="+itoa(to), p, prog); err != nil {
		return err
	}
	step("confirm")
	verb, _ := syscall.UTF16PtrFromString("runas")
	file, _ := syscall.UTF16PtrFromString(p)
	args, _ := syscall.UTF16PtrFromString("/SILENT")
	r, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(file)), uintptr(unsafe.Pointer(args)), 0, 1)
	if r <= 32 {
		return userError{"إذن ويندوز اترفض، فالتحديث ماتثبتش. جرّب تاني ووافق عليه.", errors.New("ShellExecute " + itoa(int(r)))}
	}
	step("installing")
	return nil
}

func stubLines(clear bool) []string { return nil }
