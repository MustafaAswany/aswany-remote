package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"strings"
	"time"
)

// beaconPort is where the phone listens while it is looking for its computer.
const beaconPort = 8766

// NetInfo is what the system says about the Wi-Fi link and the screens. A screen on an HDMI
// cable next to the laptop can drown 2.4 GHz Wi-Fi, so both are watched together.
type NetInfo struct {
	Wifi    bool     `json:"wifi"`
	Chan    int      `json:"chan"` // 1-14 = 2.4 GHz
	Rssi    int      `json:"rssi"` // dBm, 0 = unknown
	Screens []string `json:"screens"`
	Ext     bool     `json:"ext"` // a screen on a cable
}

func (n NetInfo) band24() bool { return n.Wifi && n.Chan >= 1 && n.Chan <= 14 }

func (s *Server) hello() []byte {
	s.mu.Lock()
	name := s.cfg.Name
	s.mu.Unlock()
	b, _ := json.Marshal(map[string]any{"app": "aswany-remote", "name": name, "id": s.cfg.ID, "port": s.port, "ver": Version})
	return b
}

// homeAddr is the phone's address on the home network, or "" when it came from outside.
func homeAddr(remote string) string {
	host, _, err := net.SplitHostPort(remote)
	if err != nil {
		host = remote
	}
	ip := net.ParseIP(host).To4()
	if ip == nil || !ip.IsPrivate() {
		return ""
	}
	return ip.String()
}

func sameNet(a, b string) bool {
	i, j := strings.LastIndex(a, "."), strings.LastIndex(b, ".")
	return i > 0 && j > 0 && a[:i] == b[:j]
}

// netLoop keeps an eye on what usually cuts the line (screens, Wi-Fi, sleep), writes it to the
// log, and calls out to the paired phones: a phone that cannot find the computer on a noisy
// Wi-Fi can often still hear it.
func (s *Server) netLoop() {
	pc, err := net.ListenPacket("udp4", ":0")
	if err != nil {
		log.Println("beacon:", err)
		return
	}
	defer pc.Close()
	var last, ipsWas string
	var ips []string
	busy := false
	tick := time.Now().Round(0)
	eager := time.Now().Add(3 * time.Minute) // call out often for a while after anything changes
	var called time.Time
	for n := 0; ; n++ {
		if n > 0 {
			time.Sleep(1500 * time.Millisecond)
		}
		now := time.Now().Round(0) // wall clock, so time spent asleep counts
		if gap := now.Sub(tick); gap > 20*time.Second {
			log.Printf("the computer was asleep or frozen for %ds", int(gap.Seconds()))
			eager = time.Now().Add(3 * time.Minute)
		}
		tick = now
		if n%2 == 0 {
			ni := beNet()
			ips = localIPs()
			sig := fmt.Sprint(ips, ni.Wifi, ni.Chan, ni.Screens)
			if sig != last {
				log.Printf("network %v, wifi %v channel %d signal %d dBm, screens %v", ips, ni.Wifi, ni.Chan, ni.Rssi, ni.Screens)
				last = sig
				eager = time.Now().Add(3 * time.Minute)
			}
			ipsWas = strings.Join(ips, " ")
			s.mu.Lock()
			s.net = ni
			s.mu.Unlock()
		}
		s.mu.Lock()
		gone := s.lastGone
		var to []string
		for _, d := range s.cfg.Devices {
			if d.Addr != "" {
				to = append(to, d.Addr)
			}
		}
		s.mu.Unlock()
		looking := time.Now().Before(eager) || time.Since(gone) < 3*time.Minute
		on := s.authedCount() > 0
		if want := on || looking; want != busy || n%20 == 0 {
			busy = want
			beWifiBusy(want)
		}
		if on || ipsWas == "" || (!looking && time.Since(called) < 15*time.Second) {
			continue
		}
		called = time.Now()
		msg := s.hello()
		for _, a := range to {
			for _, ip := range ips {
				if sameNet(a, ip) {
					pc.WriteTo(msg, &net.UDPAddr{IP: net.ParseIP(a), Port: beaconPort})
					break
				}
			}
		}
	}
}
