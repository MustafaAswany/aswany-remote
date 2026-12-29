package main

import (
	"sync"
	"syscall"
	"unsafe"
)

var (
	wlanapi      = syscall.NewLazyDLL("wlanapi.dll")
	pWlanOpen    = wlanapi.NewProc("WlanOpenHandle")
	pWlanClose   = wlanapi.NewProc("WlanCloseHandle")
	pWlanEnum    = wlanapi.NewProc("WlanEnumInterfaces")
	pWlanQuery   = wlanapi.NewProc("WlanQueryInterface")
	pWlanSet     = wlanapi.NewProc("WlanSetInterface")
	pWlanFree    = wlanapi.NewProc("WlanFreeMemory")
	pDispSizes   = user32.NewProc("GetDisplayConfigBufferSizes")
	pDispQuery   = user32.NewProc("QueryDisplayConfig")
	wlanMu       sync.Mutex
	wlanH        uintptr
	screenOutput = map[uint32]string{0: "VGA", 4: "DVI", 5: "HDMI", 10: "DisplayPort", 11: "built-in", 15: "Miracast", 0x80000000: "built-in"}
)

const (
	wlanStreaming = 3          // media streaming mode: no background scans, no power naps
	wlanChannel   = 8          // current channel number
	wlanRssi      = 0x10000102 // signal in dBm
)

// wlanIf returns the connected Wi-Fi adapter. Call with wlanMu held.
func wlanIf() (guid [16]byte, ok bool) {
	if pWlanOpen.Find() != nil {
		return
	}
	if wlanH == 0 {
		var ver uint32
		if r, _, _ := pWlanOpen.Call(2, 0, uintptr(unsafe.Pointer(&ver)), uintptr(unsafe.Pointer(&wlanH))); r != 0 {
			wlanH = 0
			return
		}
	}
	var list *struct {
		n, idx uint32
		it     [16]struct {
			guid  [16]byte
			desc  [256]uint16
			state uint32
		}
	}
	if r, _, _ := pWlanEnum.Call(wlanH, 0, uintptr(unsafe.Pointer(&list))); r != 0 || list == nil {
		pWlanClose.Call(wlanH, 0)
		wlanH = 0
		return
	}
	defer pWlanFree.Call(uintptr(unsafe.Pointer(list)))
	for i := 0; i < int(list.n) && i < len(list.it); i++ {
		if list.it[i].state == 1 {
			return list.it[i].guid, true
		}
	}
	return
}

func wlanInt(guid *[16]byte, op uintptr) int {
	var size uint32
	var p *int32
	if r, _, _ := pWlanQuery.Call(wlanH, uintptr(unsafe.Pointer(guid)), op, 0, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&p)), 0); r != 0 || p == nil {
		return 0
	}
	defer pWlanFree.Call(uintptr(unsafe.Pointer(p)))
	if size < 4 {
		return 0
	}
	return int(*p)
}

// beScreens lists how each active screen is connected.
func beScreens() (out []string, ext bool) {
	const active = 2
	var np, nm uint32
	if r, _, _ := pDispSizes.Call(active, uintptr(unsafe.Pointer(&np)), uintptr(unsafe.Pointer(&nm))); r != 0 || np == 0 || np > 64 || nm > 256 {
		return
	}
	paths, modes := make([][18]uint32, np), make([][8]uint64, nm+1) // 72 and 64 bytes each
	if r, _, _ := pDispQuery.Call(active, uintptr(unsafe.Pointer(&np)), uintptr(unsafe.Pointer(&paths[0])), uintptr(unsafe.Pointer(&nm)), uintptr(unsafe.Pointer(&modes[0])), 0); r != 0 {
		return
	}
	for i := 0; i < int(np) && i < len(paths); i++ {
		tech := paths[i][9] // targetInfo.outputTechnology
		name := screenOutput[tech]
		if name == "" {
			name = "other"
		}
		if name != "built-in" {
			ext = true
		}
		out = append(out, name)
	}
	return
}

func beNet() (n NetInfo) {
	n.Screens, n.Ext = beScreens()
	wlanMu.Lock()
	defer wlanMu.Unlock()
	if g, ok := wlanIf(); ok {
		n.Wifi = true
		n.Chan = wlanInt(&g, wlanChannel)
		n.Rssi = wlanInt(&g, wlanRssi)
	}
	return
}

// beWifiBusy asks the Wi-Fi card for steady delivery while a phone is using the computer or
// looking for it. Windows undoes it by itself when the program closes.
func beWifiBusy(on bool) {
	wlanMu.Lock()
	defer wlanMu.Unlock()
	g, ok := wlanIf()
	if !ok {
		return
	}
	var v uint32
	if on {
		v = 1
	}
	pWlanSet.Call(wlanH, uintptr(unsafe.Pointer(&g)), wlanStreaming, 4, uintptr(unsafe.Pointer(&v)), 0)
}
