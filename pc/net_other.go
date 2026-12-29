//go:build !windows

package main

import (
	"os"
	"strings"
)

// ASWANY_NET ("channel,screen,screen...") lets the tests pretend.
func beNet() (n NetInfo) {
	if v := os.Getenv("ASWANY_NET"); v != "" {
		p := strings.Split(v, ",")
		n = NetInfo{Wifi: true, Rssi: -60, Screens: p[1:]}
		for _, ch := range p[0] {
			n.Chan = n.Chan*10 + int(ch-'0')
		}
		for _, x := range n.Screens {
			n.Ext = n.Ext || x != "built-in"
		}
	}
	return
}

func beWifiBusy(on bool) {}
