package main

import (
	_ "embed"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"unsafe"
)

// Virtual Xbox 360 controller through the ViGEm bus driver, so games get a real
// analog wheel and pedals from the phone instead of key presses.

//go:embed vigem/ViGEmClient.dll
var vigemDLL []byte

//go:embed vigem/ViGEmBusSetup_x64.msi
var vigemMSI []byte

const vigemOK = 0x20000000

type xusbReport struct {
	Buttons        uint16
	LT, RT         uint8
	LX, LY, RX, RY int16
}

var pad struct {
	mu                                    sync.Mutex
	dll                                   *syscall.DLL
	alloc, free, connect, disconnect      *syscall.Proc
	tAlloc, tFree, tAdd, tRemove, tUpdate *syscall.Proc
	client, target                        uintptr
}

const padSupported = true

func padLoad() error {
	if pad.dll != nil {
		return nil
	}
	p := filepath.Join(beConfigDir(), "ViGEmClient.dll")
	if fi, err := os.Stat(p); err != nil || fi.Size() != int64(len(vigemDLL)) {
		if err := os.WriteFile(p, vigemDLL, 0644); err != nil {
			return err
		}
	}
	d, err := syscall.LoadDLL(p)
	if err != nil {
		return err
	}
	for name, dst := range map[string]**syscall.Proc{
		"vigem_alloc": &pad.alloc, "vigem_free": &pad.free, "vigem_connect": &pad.connect, "vigem_disconnect": &pad.disconnect,
		"vigem_target_x360_alloc": &pad.tAlloc, "vigem_target_free": &pad.tFree, "vigem_target_add": &pad.tAdd,
		"vigem_target_remove": &pad.tRemove, "vigem_target_x360_update": &pad.tUpdate,
	} {
		pr, err := d.FindProc(name)
		if err != nil {
			return err
		}
		*dst = pr
	}
	pad.dll = d
	return nil
}

func padConnectLocked() bool {
	if pad.client != 0 {
		return true
	}
	if padLoad() != nil {
		return false
	}
	c, _, _ := pad.alloc.Call()
	if c == 0 {
		return false
	}
	if r, _, _ := pad.connect.Call(c); uint32(r) != vigemOK {
		pad.free.Call(c)
		return false
	}
	pad.client = c
	return true
}

// padReady says whether the driver is installed and answering.
func padReady() bool {
	pad.mu.Lock()
	defer pad.mu.Unlock()
	return padConnectLocked()
}

// padPlug connects the virtual controller (Windows plays its "device connected" sound).
func padPlug() bool {
	pad.mu.Lock()
	defer pad.mu.Unlock()
	if pad.target != 0 {
		return true
	}
	if !padConnectLocked() {
		return false
	}
	t, _, _ := pad.tAlloc.Call()
	if t == 0 {
		return false
	}
	if r, _, _ := pad.tAdd.Call(pad.client, t); uint32(r) != vigemOK {
		pad.tFree.Call(t)
		// the bus may have gone away (driver removed): start clean next time
		pad.disconnect.Call(pad.client)
		pad.free.Call(pad.client)
		pad.client = 0
		return false
	}
	pad.target = t
	return true
}

func padUpdate(buttons uint16, lt, rt uint8, lx, ly int16) {
	pad.mu.Lock()
	defer pad.mu.Unlock()
	if pad.target == 0 {
		return
	}
	// XUSB_REPORT is 12 bytes: the x64 calling convention passes it by reference.
	r := xusbReport{Buttons: buttons, LT: lt, RT: rt, LX: lx, LY: ly}
	pad.tUpdate.Call(pad.client, pad.target, uintptr(unsafe.Pointer(&r)))
}

func padUnplug() {
	pad.mu.Lock()
	defer pad.mu.Unlock()
	if pad.target == 0 {
		return
	}
	pad.tRemove.Call(pad.client, pad.target)
	pad.tFree.Call(pad.target)
	pad.target = 0
}

// padInstall starts the driver setup. Windows asks for permission (UAC) on the PC screen.
func padInstall() error {
	p := filepath.Join(beConfigDir(), "ViGEmBusSetup_x64.msi")
	if err := os.WriteFile(p, vigemMSI, 0644); err != nil {
		return err
	}
	verb, _ := syscall.UTF16PtrFromString("runas")
	file, _ := syscall.UTF16PtrFromString("msiexec.exe")
	args, _ := syscall.UTF16PtrFromString(`/i "` + p + `" /passive /norestart`)
	r, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(file)), uintptr(unsafe.Pointer(args)), 0, 1)
	if r <= 32 {
		return errors.New("setup did not start")
	}
	return nil
}

// padLibCheck: the bundled client library loads and has every function we call.
func padLibCheck() error {
	pad.mu.Lock()
	defer pad.mu.Unlock()
	return padLoad()
}
