package main

// Key name -> Windows virtual-key code. ext = extended key flag.
type vkInfo struct {
	vk  uint16
	ext bool
}

var vkTable = map[string]vkInfo{
	"backspace": {0x08, false}, "tab": {0x09, false}, "enter": {0x0D, false}, "shift": {0x10, false},
	"ctrl": {0x11, false}, "alt": {0x12, false}, "pause": {0x13, false}, "caps": {0x14, false},
	"esc": {0x1B, false}, "space": {0x20, false},
	"pgup": {0x21, true}, "pgdn": {0x22, true}, "end": {0x23, true}, "home": {0x24, true},
	"left": {0x25, true}, "up": {0x26, true}, "right": {0x27, true}, "down": {0x28, true},
	"prtsc": {0x2C, true}, "ins": {0x2D, true}, "del": {0x2E, true},
	"win": {0x5B, true}, "cmd": {0x5B, true}, "menu": {0x5D, true},
	"num*": {0x6A, false}, "num+": {0x6B, false}, "num-": {0x6D, false}, "num.": {0x6E, false}, "num/": {0x6F, true},
	"numlock": {0x90, true}, "scroll": {0x91, false},
	";": {0xBA, false}, "=": {0xBB, false}, ",": {0xBC, false}, "-": {0xBD, false}, ".": {0xBE, false},
	"/": {0xBF, false}, "`": {0xC0, false}, "[": {0xDB, false}, "\\": {0xDC, false}, "]": {0xDD, false}, "'": {0xDE, false},
	"mute": {0xAD, true}, "voldown": {0xAE, true}, "volup": {0xAF, true},
	"next": {0xB0, true}, "prev": {0xB1, true}, "stop": {0xB2, true}, "play": {0xB3, true},
	"browserback": {0xA6, true}, "browserfwd": {0xA7, true},
}

func init() {
	for c := 'a'; c <= 'z'; c++ {
		vkTable[string(c)] = vkInfo{uint16(c - 'a' + 0x41), false}
	}
	for c := '0'; c <= '9'; c++ {
		vkTable[string(c)] = vkInfo{uint16(c), false}
		vkTable["num"+string(c)] = vkInfo{uint16(c - '0' + 0x60), false}
	}
	for i := 1; i <= 24; i++ {
		vkTable["f"+itoa(i)] = vkInfo{uint16(0x70 + i - 1), false}
	}
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	s := ""
	for i > 0 {
		s = string(rune('0'+i%10)) + s
		i /= 10
	}
	return s
}

type WinInfo struct {
	H     uint64 `json:"h"`
	Title string `json:"title"`
	Exe   string `json:"exe"`
}

type ShotInfo struct {
	SW, SH int // source monitor size
	CX, CY int // cursor position relative to the monitor
	W, H   int // jpeg size
	Mon    int // 1-based monitor shown
	Count  int // number of monitors
}

type AppLink struct {
	Name string `json:"name"`
	Path string `json:"-"`
}

type Stats struct {
	CPU  int `json:"cpu"`  // percent
	RAM  int `json:"ram"`  // percent
	Batt int `json:"batt"` // percent, -1 = none
	AC   int `json:"ac"`   // 1 plugged
}
