package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"sync"
	"time"
)

// Controlling another computer from this one. The window (local/desk.html) speaks the same
// protocol as the phone; this file finds the other computers and carries the connection.

type Peer struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	IP   string `json:"ip"`
	Port int    `json:"port"`
	On   bool   `json:"on,omitempty"`
}

type pingInfo struct {
	App  string `json:"app"`
	Name string `json:"name"`
	ID   string `json:"id"`
	Port int    `json:"port"`
}

// lanPeers asks the whole network who runs Aswany Remote, the way the phone does.
func lanPeers(self string, wait time.Duration) []Peer {
	pc, err := net.ListenPacket("udp4", ":0")
	if err != nil {
		return nil
	}
	defer pc.Close()
	to := []net.IP{net.IPv4bcast}
	ifs, _ := net.Interfaces()
	for _, in := range ifs {
		if in.Flags&net.FlagUp == 0 || in.Flags&net.FlagBroadcast == 0 {
			continue
		}
		addrs, _ := in.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil && len(n.Mask) == 4 {
				b := make(net.IP, 4)
				for i := range b {
					b[i] = n.IP.To4()[i] | ^n.Mask[i]
				}
				to = append(to, b)
			}
		}
	}
	for round := 0; round < 2; round++ {
		for _, ip := range to {
			pc.WriteTo([]byte("ASWANY_REMOTE?"), &net.UDPAddr{IP: ip, Port: basePort})
		}
	}
	pc.SetReadDeadline(time.Now().Add(wait))
	seen := map[string]bool{self: true}
	var out []Peer
	buf := make([]byte, 2048)
	for {
		n, from, err := pc.ReadFrom(buf)
		if err != nil {
			return out
		}
		var p pingInfo
		if json.Unmarshal(buf[:n], &p) != nil || p.App != "aswany-remote" || p.ID == "" || seen[p.ID] {
			continue
		}
		seen[p.ID] = true
		out = append(out, Peer{ID: p.ID, Name: p.Name, IP: from.(*net.UDPAddr).IP.String(), Port: p.Port, On: true})
	}
}

func pingPeer(ip string, port int) (Peer, error) {
	cl := http.Client{Timeout: 3 * time.Second}
	r, err := cl.Get("http://" + net.JoinHostPort(ip, strconv.Itoa(port)) + "/ping")
	if err != nil {
		return Peer{}, err
	}
	defer r.Body.Close()
	var p pingInfo
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&p); err != nil || p.App != "aswany-remote" || p.ID == "" {
		return Peer{}, fmt.Errorf("not Aswany Remote")
	}
	return Peer{ID: p.ID, Name: p.Name, IP: ip, Port: port, On: true}, nil
}

// peers lists the computers on this network, plus the ones controlled before.
func (s *Server) peers() []Peer {
	list := lanPeers(s.cfg.ID, 900*time.Millisecond)
	here := map[string]bool{}
	for _, p := range list {
		here[p.ID] = true
	}
	s.mu.Lock()
	var old []Peer
	for id, p := range s.cfg.Peers {
		if !here[id] {
			old = append(old, *p)
		}
	}
	s.mu.Unlock()
	var wg sync.WaitGroup
	for i := range old {
		wg.Add(1)
		go func(p *Peer) {
			defer wg.Done()
			q, err := pingPeer(p.IP, p.Port)
			if p.On = err == nil && q.ID == p.ID; p.On {
				p.Name = q.Name
			}
		}(&old[i])
	}
	wg.Wait()
	list = append(list, old...)
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].On != list[j].On {
			return list[i].On
		}
		return list[i].Name < list[j].Name
	})
	return list
}

// peerAddr reads ?ip=&port= and accepts only addresses where Aswany Remote can be listening.
func peerAddr(q url.Values) (string, int, bool) {
	ip := net.ParseIP(q.Get("ip"))
	port := basePort
	if v := q.Get("port"); v != "" {
		port, _ = strconv.Atoi(v)
	}
	if ip == nil || port < basePort || port >= basePort+10 {
		return "", 0, false
	}
	return ip.String(), port, true
}

// handlePeerAPI serves this computer's own window only (see localOnly).
func (s *Server) handlePeerAPI(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if r.URL.Path == "/api/relay" {
		s.relay(w, r)
		return
	}
	if r.Method != "POST" {
		http.Error(w, "POST", 405)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	reply := func(v any) { json.NewEncoder(w).Encode(v) }
	switch r.URL.Path {
	case "/api/peers":
		reply(map[string]any{"list": append([]Peer{}, s.peers()...)})
	case "/api/peers/forget":
		s.mu.Lock()
		delete(s.cfg.Peers, q.Get("id"))
		s.save()
		s.mu.Unlock()
		reply(map[string]any{"ok": true})
	case "/api/control":
		ip, port, ok := peerAddr(q)
		if !ok {
			reply(map[string]any{"err": "اكتب العنوان زي ما هو ظاهر على الكمبيوتر التاني، مثلًا 192.168.1.10"})
			return
		}
		p, err := pingPeer(ip, port)
		if err != nil {
			reply(map[string]any{"err": "الكمبيوتر ده مش بيرد. اتأكد إنه صاحي وإن Aswany Remote شغال عليه، وإن الجهازين على نفس الشبكة أو على Tailscale."})
			return
		}
		if p.ID == s.cfg.ID {
			reply(map[string]any{"err": "ده عنوان الجهاز اللي انت قاعد عليه."})
			return
		}
		s.mu.Lock()
		if s.cfg.Peers == nil {
			s.cfg.Peers = map[string]*Peer{}
		}
		s.cfg.Peers[p.ID] = &Peer{ID: p.ID, Name: p.Name, IP: p.IP, Port: p.Port}
		s.save()
		s.mu.Unlock()
		v := url.Values{"ip": {ip}, "port": {strconv.Itoa(port)}, "name": {p.Name}}
		beOpenControl(fmt.Sprintf("http://127.0.0.1:%d/local/desk.html#%s", s.port, v.Encode()), p.Name)
		reply(map[string]any{"ok": true})
	case "/api/clip": // this computer's own clipboard, for copy and paste across the two
		if r.URL.Query().Get("set") == "1" {
			b, err := io.ReadAll(io.LimitReader(r.Body, 400000))
			reply(map[string]any{"ok": err == nil && len(b) > 0 && beClipSet(string(b))})
			return
		}
		reply(map[string]any{"s": beClipGet()})
	default:
		http.NotFound(w, r)
	}
}

// relay joins the control window to the other computer. Going through the program keeps the
// window on one address, so pairing is remembered whichever network the other computer is on.
func (s *Server) relay(w http.ResponseWriter, r *http.Request) {
	ip, port, ok := peerAddr(r.URL.Query())
	key := r.Header.Get("Sec-WebSocket-Key")
	hj, can := w.(http.Hijacker)
	if !ok || !can || key == "" {
		http.Error(w, "bad request", 400)
		return
	}
	host := net.JoinHostPort(ip, strconv.Itoa(port))
	up, err := net.DialTimeout("tcp", host, 6*time.Second)
	if err != nil {
		http.Error(w, "unreachable", 502)
		return
	}
	defer up.Close()
	c, brw, err := hj.Hijack()
	if err != nil {
		return
	}
	defer c.Close()
	// The far side answers the page's own handshake; after that the bytes pass straight through.
	if _, err := fmt.Fprintf(up, "GET /ws HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: %s\r\n\r\n", host, key); err != nil {
		return
	}
	done := make(chan struct{}, 2)
	go func() { io.Copy(up, brw); done <- struct{}{} }()
	go func() { io.Copy(c, up); done <- struct{}{} }()
	<-done
}
