package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

//go:embed all:www
var wwwFS embed.FS

//go:embed local
var localFS embed.FS

const (
	basePort = 8765
)

type Device struct {
	Name  string `json:"name"`
	Token string `json:"token"`
	Last  int64  `json:"last"`
	Addr  string `json:"addr,omitempty"` // last address on the home network
}

type Config struct {
	ID           string             `json:"id"`
	Name         string             `json:"name"`
	Devices      map[string]*Device `json:"devices"`
	FirstRunDone bool               `json:"firstRunDone"`
	OpenLAN      bool               `json:"openLan"`
	Peers        map[string]*Peer   `json:"peers,omitempty"` // computers controlled from this one
}

type client struct {
	ws     *wsConn
	authed bool
	sid    string
	devID  string
	name   string
	remote string
	fx, fy float64 // fractional mouse remainder
	wx, wy float64 // fractional wheel remainder
	sync   bool
	held   map[string]bool
	btn    map[int]bool
	mu     sync.Mutex
	artID  string
	since  int64
	batt   int
	chg    bool
	model  string
	drv    *drive
	gheld  map[string]bool
	bg     bool              // the phone app went to the background
	kind   string            // "pc" when another computer is in control
	chars  map[string]func() // typed characters still held down -> how to let go
}

func (c *client) send(v any) {
	if c.ws == nil {
		return
	}
	b, _ := json.Marshal(v)
	c.ws.Write(opText, b)
}

// kick must run outside the server lock: writing to a phone that vanished can take seconds.
func (c *client) kick(forget bool) {
	m := map[string]any{"t": "kicked"}
	if forget {
		m["forget"] = true
	}
	c.send(m)
	time.Sleep(150 * time.Millisecond)
	c.ws.Close()
}

type Server struct {
	mu        sync.Mutex
	cfg       Config
	cfgPath   string
	port      int
	pin       string
	pinFails  int
	pinLock   time.Time
	qrKey     string
	qrTime    time.Time
	clients   map[*client]bool
	lastPop   time.Time
	apps      []AppLink
	appsTime  time.Time
	upd       *updater
	net       NetInfo
	lastGone  time.Time // when a phone last disconnected
	uiGo      string    // page the window should jump to
	outbox    map[string]outItem
	media     *mediaHub
	chat      *chatStore
	nonces    map[string]time.Time
	phoneClip string
}

func randHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func newPin() string {
	n, _ := rand.Int(rand.Reader, big.NewInt(1000000))
	return fmt.Sprintf("%06d", n.Int64())
}

func NewServer() *Server {
	s := &Server{clients: map[*client]bool{}, outbox: map[string]outItem{}, media: &mediaHub{}, upd: &updater{s: UpdState{St: "idle"}}, nonces: map[string]time.Time{}, pin: newPin(), qrKey: randHex(12), qrTime: time.Now()}
	dir := beConfigDir()
	os.MkdirAll(dir, 0o700)
	s.cfgPath = filepath.Join(dir, "config.json")
	if b, err := os.ReadFile(s.cfgPath); err == nil {
		json.Unmarshal(b, &s.cfg)
	}
	if s.cfg.ID == "" {
		s.cfg.ID = randHex(8)
	}
	if s.cfg.Name == "" {
		s.cfg.Name, _ = os.Hostname()
		if s.cfg.Name == "" {
			s.cfg.Name = "My PC"
		}
	}
	if s.cfg.Devices == nil {
		s.cfg.Devices = map[string]*Device{}
	}
	s.save()
	s.chat = newChatStore()
	return s
}

// save must be called with mu held or before serving.
func (s *Server) save() {
	b, _ := json.MarshalIndent(s.cfg, "", " ")
	writeFileSafe(s.cfgPath, b)
}

func localIPs() []string {
	var first string
	if c, err := net.Dial("udp4", "8.8.8.8:80"); err == nil {
		first = c.LocalAddr().(*net.UDPAddr).IP.String()
		c.Close()
	}
	var out []string
	if first != "" {
		out = append(out, first)
	}
	ifs, _ := net.Interfaces()
	var rest []string
	for _, in := range ifs {
		if in.Flags&net.FlagUp == 0 || in.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := in.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok || ipn.IP.To4() == nil || ipn.IP.IsLinkLocalUnicast() {
				continue
			}
			ip := ipn.IP.String()
			if ip != first {
				rest = append(rest, ip)
			}
		}
	}
	sort.Slice(rest, func(i, j int) bool {
		return strings.HasPrefix(rest[i], "192.168.") && !strings.HasPrefix(rest[j], "192.168.")
	})
	return append(out, rest...)
}

// outsideIP is this computer's Tailscale address (100.64.0.0/10), or "". The phone keeps it next to
// the home address, so it can still find the computer from another network.
func outsideIP() string { return pickOutside(localIPs()) }

func pickOutside(ips []string) string {
	for _, s := range ips {
		if ip := net.ParseIP(s).To4(); ip != nil && ip[0] == 100 && ip[1]&0xc0 == 64 {
			return s
		}
	}
	return ""
}

func isLocalReq(r *http.Request) bool {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return false
	}
	h := r.Host
	if i := strings.LastIndex(h, ":"); i > 0 {
		h = h[:i]
	}
	return h == "127.0.0.1" || h == "localhost"
}

func cors(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Private-Network", "true")
}

func (s *Server) Start() error {
	mux := http.NewServeMux()
	sub, _ := fs.Sub(wwwFS, "www")
	fileSrv := http.FileServer(http.FS(sub))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		fileSrv.ServeHTTP(w, r)
	})
	mux.HandleFunc("/ping", func(w http.ResponseWriter, r *http.Request) {
		cors(w)
		w.Header().Set("Content-Type", "application/json")
		s.mu.Lock()
		name := s.cfg.Name
		s.mu.Unlock()
		json.NewEncoder(w).Encode(map[string]any{"app": "aswany-remote", "name": name, "id": s.cfg.ID, "port": s.port, "ver": Version})
	})
	mux.HandleFunc("/ws", s.handleWS)
	mux.HandleFunc("/upload", s.handleUpload)
	mux.HandleFunc("/file", s.handleFile)
	mux.HandleFunc("/dl", s.handleDl)
	mux.HandleFunc("/chatfile", s.handleChatFile)
	mux.HandleFunc("/nonce", s.handleNonce)
	mux.HandleFunc("/cmd", s.handleCmd)
	lsub, _ := fs.Sub(localFS, "local")
	mux.Handle("/local/", http.StripPrefix("/local/", s.localOnly(http.FileServer(http.FS(lsub)))))
	mux.Handle("/api/", s.localOnly(http.HandlerFunc(s.handleAPI)))
	if !realBackend {
		mux.HandleFunc("/debug/log", func(w http.ResponseWriter, r *http.Request) {
			stubLogDump(w, r.URL.Query().Get("clear") != "")
		})
	}

	var ln net.Listener
	var err error
	for p := basePort; p < basePort+10; p++ {
		ln, err = net.Listen("tcp4", fmt.Sprintf(":%d", p))
		if err == nil {
			s.port = p
			break
		}
	}
	if err != nil {
		return err
	}
	go forever("discovery", s.udpResponder)
	go forever("active window", s.watchActive)
	go forever("clipboard", s.clipLoop)
	go forever("updates", s.updateLoop)
	go forever("stay awake", s.awakeLoop)
	go forever("network", s.netLoop)
	go s.serve(ln, mux)
	return nil
}

// serve answers phones for as long as the program runs. If the listener ever dies
// (network stack reset after sleep), it is opened again on the same port.
func (s *Server) serve(ln net.Listener, h http.Handler) {
	for {
		err := http.Serve(ln, h)
		log.Println("server stopped:", err)
		ln.Close()
		for {
			time.Sleep(time.Second)
			if ln, err = net.Listen("tcp4", fmt.Sprintf(":%d", s.port)); err == nil {
				log.Println("listening again on", s.port)
				break
			}
		}
	}
}

// awakeLoop stops the PC from going to sleep by itself while a phone is connected.
// (Closing the lid still follows the Windows setting.)
func (s *Server) awakeLoop() {
	for {
		if s.authedCount() > 0 {
			beStayAwake()
		}
		time.Sleep(30 * time.Second)
	}
}

func (s *Server) localOnly(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLocalReq(r) {
			http.Error(w, "local only", 403)
			return
		}
		// A website open in this computer's browser can reach 127.0.0.1 too: only our own window may ask.
		if o := r.Header.Get("Origin"); o != "" {
			if u, err := url.Parse(o); err != nil || u.Host != r.Host {
				http.Error(w, "own window only", 403)
				return
			}
		}
		w.Header().Set("Cache-Control", "no-store")
		h.ServeHTTP(w, r)
	})
}

func (s *Server) PairURL() string { return fmt.Sprintf("http://127.0.0.1:%d/local/pair.html", s.port) }

func (s *Server) handleAPI(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/chat") {
		if r.Method != "POST" && !(r.URL.Path == "/api/chat" || r.URL.Path == "/api/chat/file") {
			http.Error(w, "POST", 405)
			return
		}
		s.handleChatAPI(w, r)
		return
	}
	switch r.URL.Path {
	case "/api/relay", "/api/peers", "/api/peers/forget", "/api/control", "/api/clip":
		s.handlePeerAPI(w, r)
		return
	}
	if r.URL.Path == "/api/openurl" && r.Method == "POST" {
		if u, err := url.Parse(r.URL.Query().Get("u")); err == nil && (u.Scheme == "http" || u.Scheme == "https") {
			beOpen(u.String())
		}
		w.Write([]byte("{}"))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	q := r.URL.Query()

	if r.URL.Path != "/api/info" && r.Method != "POST" {
		http.Error(w, "POST", 405)
		return
	}
	s.mu.Lock()
	switch r.URL.Path {
	case "/api/kick":
		for c := range s.clients {
			if c.authed && (c.devID == q.Get("id") || q.Get("id") == "*") {
				go c.kick(false)
			}
		}
	case "/api/revoke":
		delete(s.cfg.Devices, q.Get("id"))
		s.save()
		for c := range s.clients {
			if c.devID == q.Get("id") {
				go c.kick(true)
			}
		}
	case "/api/rename":
		if n := strings.TrimSpace(q.Get("name")); n != "" && len(n) < 60 {
			s.cfg.Name = n
			s.save()
		}
	case "/api/perm":
		s.mu.Unlock()
		beOpenPerm(q.Get("open"))
		s.mu.Lock()
	case "/api/update":
		s.mu.Unlock()
		switch {
		case q.Get("check") == "1":
			s.upd.check()
		case q.Get("ok") == "1": // the result was seen
			s.upd.set(func(u *UpdState) { *u = UpdState{St: "idle"} })
		default:
			go s.upd.install()
			time.Sleep(50 * time.Millisecond)
		}
		s.mu.Lock()
	case "/api/show":
		go beOpenUI(s.PairURL())
	case "/api/open":
		s.cfg.OpenLAN = q.Get("on") == "1"
		s.save()
	case "/api/autostart":
		s.mu.Unlock()
		beAutostartSet(q.Get("on") == "1")
		s.mu.Lock()
	}
	if time.Since(s.qrTime) > 10*time.Minute {
		s.qrKey, s.qrTime = randHex(12), time.Now()
	}
	type dev struct {
		ID, Name string
		Last     int64
		Online   bool
	}
	var devs []dev
	for id, d := range s.cfg.Devices {
		on := false
		for c := range s.clients {
			if c.authed && c.devID == id {
				on = true
			}
		}
		devs = append(devs, dev{id, d.Name, d.Last, on})
	}
	sort.Slice(devs, func(i, j int) bool { return devs[i].Last > devs[j].Last })
	type conn struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		IP    string `json:"ip"`
		Since int64  `json:"since"`
		Batt  int    `json:"batt"`
		Chg   bool   `json:"chg"`
		Model string `json:"model"`
		Kind  string `json:"kind"`
	}
	conns := []conn{}
	for c := range s.clients {
		if c.authed {
			host, _, _ := net.SplitHostPort(c.remote)
			c.mu.Lock()
			conns = append(conns, conn{c.devID, c.name, host, c.since, c.batt, c.chg, c.model, c.kind})
			c.mu.Unlock()
		}
	}
	sort.Slice(conns, func(i, j int) bool { return conns[i].Since < conns[j].Since })
	out := map[string]any{
		"name": s.cfg.Name, "port": s.port, "pin": s.pin, "key": s.qrKey, "ips": localIPs(),
		"connected": conns, "chatSeq": s.chat.lastSeq(), "devices": devs, "ver": Version, "go": s.uiGo, "site": pagesURL, "net": s.net, "w24": s.net.band24() && s.net.Ext,
		"locked": time.Now().Before(s.pinLock), "openLan": s.cfg.OpenLAN,
	}
	s.uiGo = ""
	s.mu.Unlock()
	out["upd"], out["update"] = s.upd.get()
	out["autostart"] = beAutostartGet()
	out["os"] = runtime.GOOS
	out["perm"] = bePerm()
	json.NewEncoder(w).Encode(out)
}

func (s *Server) udpResponder() {
	pc, err := net.ListenPacket("udp4", fmt.Sprintf(":%d", basePort))
	if err != nil {
		log.Println("udp:", err)
		return
	}
	defer pc.Close()
	buf := make([]byte, 2048)
	bad := 0
	for {
		n, addr, err := pc.ReadFrom(buf)
		if err != nil {
			// Windows reports oversized or refused packets as errors here; they are harmless.
			// If it keeps failing (network went away), return: the socket is opened again.
			if bad++; bad > 20 {
				log.Println("udp:", err)
				return
			}
			time.Sleep(50 * time.Millisecond)
			continue
		}
		bad = 0
		if string(buf[:n]) != "ASWANY_REMOTE?" {
			continue
		}
		pc.WriteTo(s.hello(), addr)
	}
}

// openAt brings up the window on one of its pages (home, chat, set).
func (s *Server) openAt(tab string) {
	s.mu.Lock()
	s.uiGo = tab
	s.mu.Unlock()
	beOpenUI(s.PairURL())
}

func (s *Server) kickAll() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for c := range s.clients {
		if c.authed {
			go c.kick(false)
		}
	}
}

func (s *Server) authedCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for c := range s.clients {
		if c.authed {
			n++
		}
	}
	return n
}

func (s *Server) broadcast(v any) {
	s.mu.Lock()
	var list []*client
	for c := range s.clients {
		if c.authed {
			list = append(list, c)
		}
	}
	s.mu.Unlock()
	for _, c := range list {
		c.send(v)
	}
}

func (s *Server) watchActive() {
	last := ""
	for {
		time.Sleep(600 * time.Millisecond)
		if s.authedCount() == 0 {
			last = ""
			continue
		}
		exe, title := beActive()
		adm := beBlocked()
		if now := fmt.Sprint(exe, "|", title, "|", adm); now != last {
			last = now
			s.broadcast(map[string]any{"t": "app", "exe": exe, "title": title, "adm": adm})
		}
	}
}

func (s *Server) popPairPage() {
	s.mu.Lock()
	ok := time.Since(s.lastPop) > 20*time.Second
	if ok {
		s.lastPop = time.Now()
	}
	s.mu.Unlock()
	if ok {
		beOpenUI(s.PairURL())
	}
}

type msg struct {
	T     string   `json:"t"`
	X     float64  `json:"x"`
	Y     float64  `json:"y"`
	B     int      `json:"b"`
	D     int      `json:"d"`
	N     int      `json:"n"`
	C     int      `json:"c"`
	K     []string `json:"k"`
	S     string   `json:"s"`
	Op    string   `json:"op"`
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Pin   string   `json:"pin"`
	Mac   string   `json:"mac"`
	Qk    string   `json:"qk"`
	H     uint64   `json:"h"`
	After int      `json:"after"`
	W     int      `json:"w"`
	Q     int      `json:"q"`
	URL   string   `json:"url"`
	Paste bool     `json:"paste"`
	I     int      `json:"i"`
	Path  string   `json:"path"`
	On    bool     `json:"on"`
	Quiet bool     `json:"quiet"`
	V     float64  `json:"v"`
	Seq   int64    `json:"seq"`
	Mon   int      `json:"mon"`
}

// privateAddr reports whether a remote address is on a local network (not the internet).
func privateAddr(remote string) bool {
	host, _, err := net.SplitHostPort(remote)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && (ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast())
}

func cleanName(n string) string {
	n = strings.TrimSpace(n)
	if len(n) > 60 {
		n = n[:60]
	}
	if n == "" {
		n = "موبايل"
	}
	return n
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	if closing.Load() {
		http.Error(w, "restarting", 503)
		return
	}
	ws, err := wsUpgrade(w, r)
	if err != nil {
		return
	}
	c := &client{ws: ws, remote: r.RemoteAddr, held: map[string]bool{}, gheld: map[string]bool{}, btn: map[int]bool{}}
	nonce := randHex(16)
	s.mu.Lock()
	s.clients[c] = true
	name := s.cfg.Name
	s.mu.Unlock()
	defer func() {
		// Never leave keys or buttons stuck if the phone drops mid-gesture.
		for k := range c.held {
			beKey(k, false)
		}
		for k := range c.gheld {
			beGameKey(k, false)
		}
		for _, up := range c.chars {
			up()
		}
		c.driveStop()
		for b := range c.btn {
			beButton(b, false)
		}
		s.mu.Lock()
		delete(s.clients, c)
		s.mu.Unlock()
		ws.Close()
	}()
	c.send(map[string]any{"t": "hi", "nonce": nonce, "name": name, "id": s.cfg.ID, "ver": Version})

	for {
		op, data, err := ws.Read()
		if err != nil {
			if c.authed {
				why := ""
				if c.bg {
					why = " (the app was in the background)"
				}
				log.Printf("phone %q disconnected after %ds%s: %v", c.name, time.Now().Unix()-c.since, why, err)
				s.mu.Lock()
				s.lastGone = time.Now()
				s.mu.Unlock()
			}
			return
		}
		if op != opText {
			continue
		}
		var m msg
		if json.Unmarshal(data, &m) != nil {
			continue
		}
		if !c.authed {
			s.preAuth(c, &m, nonce)
			continue
		}
		func() {
			defer guard("message " + m.T)
			s.handle(c, &m)
		}()
	}
}

func (s *Server) welcome(c *client) {
	c.authed = true
	c.sid = randHex(16)
	c.since = time.Now().Unix()
	c.batt = -1
	log.Printf("phone %q connected from %s", c.name, c.remote)
	s.mu.Lock()
	ni := s.net
	if d, a := s.cfg.Devices[c.devID], homeAddr(c.remote); d != nil && a != "" && d.Addr != a {
		d.Addr = a
		s.save()
	}
	s.mu.Unlock()
	exe, title := beActive()
	c.send(map[string]any{"t": "ok", "sid": c.sid, "exe": exe, "title": title, "real": realBackend, "os": runtime.GOOS, "perm": bePerm(), "macs": hwAddrs(), "wan": outsideIP(), "w24": ni.band24(), "ch": true, "rs": true, "adm": beBlocked()})
	go trayNotify("Aswany Remote", c.name+" اتصل بالكمبيوتر")
	s.ensureMedia()
	h := s.media
	h.mu.Lock()
	ms, art := h.state, h.art
	h.mu.Unlock()
	if ms.St != "" {
		s.sendMedia(c, ms, art)
	}
}

func (s *Server) preAuth(c *client, m *msg, nonce string) {
	switch m.T {
	case "auth":
		s.mu.Lock()
		d := s.cfg.Devices[m.ID]
		var okAuth bool
		if d != nil {
			h := hmac.New(sha256.New, []byte(d.Token))
			h.Write([]byte(nonce))
			want := hex.EncodeToString(h.Sum(nil))
			okAuth = subtle.ConstantTimeCompare([]byte(want), []byte(m.Mac)) == 1
			if okAuth {
				d.Last = time.Now().Unix()
				c.devID, c.name = m.ID, d.Name
				s.save()
			}
		}
		s.mu.Unlock()
		if okAuth {
			s.welcome(c)
		} else {
			c.send(map[string]any{"t": "unknown"})
		}
	case "pairreq":
		s.mu.Lock()
		open := s.cfg.OpenLAN
		s.mu.Unlock()
		if open && privateAddr(c.remote) && len(m.ID) >= 8 && len(m.ID) <= 64 {
			// "Same Wi-Fi, no code" mode: trust any phone on the local network.
			s.mu.Lock()
			tok := randHex(24)
			c.devID, c.name = m.ID, cleanName(m.Name)
			s.cfg.Devices[m.ID] = &Device{Name: c.name, Token: tok, Last: time.Now().Unix()}
			s.save()
			s.mu.Unlock()
			c.send(map[string]any{"t": "paired", "token": tok})
			s.welcome(c)
			return
		}
		go s.popPairPage()
		c.send(map[string]any{"t": "needpin"})
	case "pair":
		if len(m.ID) < 8 || len(m.ID) > 64 {
			return
		}
		s.mu.Lock()
		if time.Now().Before(s.pinLock) {
			s.mu.Unlock()
			c.send(map[string]any{"t": "bad", "locked": true})
			return
		}
		good := false
		if m.Qk != "" {
			good = time.Since(s.qrTime) < 15*time.Minute && subtle.ConstantTimeCompare([]byte(m.Qk), []byte(s.qrKey)) == 1
		} else {
			good = subtle.ConstantTimeCompare([]byte(m.Pin), []byte(s.pin)) == 1
		}
		if !good {
			s.pinFails++
			left := 5 - s.pinFails
			if left <= 0 {
				s.pinFails = 0
				s.pinLock = time.Now().Add(2 * time.Minute)
				s.pin = newPin()
				s.qrKey, s.qrTime = randHex(12), time.Now()
			}
			s.mu.Unlock()
			c.send(map[string]any{"t": "bad", "left": left})
			return
		}
		s.pinFails = 0
		s.pin = newPin()
		s.qrKey, s.qrTime = randHex(12), time.Now()
		tok := randHex(24)
		c.devID, c.name = m.ID, cleanName(m.Name)
		s.cfg.Devices[m.ID] = &Device{Name: c.name, Token: tok, Last: time.Now().Unix()}
		s.save()
		s.mu.Unlock()
		c.send(map[string]any{"t": "paired", "token": tok})
		s.welcome(c)
	}
}

func tapKeys(keys []string) {
	if len(keys) == 0 || len(keys) > 6 {
		return
	}
	for _, k := range keys {
		if _, ok := vkTable[k]; !ok {
			return
		}
	}
	for _, k := range keys {
		beKey(k, true)
	}
	for i := len(keys) - 1; i >= 0; i-- {
		beKey(keys[i], false)
	}
}

func (s *Server) handle(c *client, m *msg) {
	switch m.T {
	case "m":
		c.fx += m.X
		c.fy += m.Y
		ix, iy := math.Trunc(c.fx), math.Trunc(c.fy)
		c.fx -= ix
		c.fy -= iy
		if ix != 0 || iy != 0 {
			beMove(int(ix), int(iy))
		}
	case "b":
		if m.B < 0 || m.B > 2 {
			return
		}
		down := m.D == 1
		if down {
			c.btn[m.B] = true
		} else {
			delete(c.btn, m.B)
		}
		beButton(m.B, down)
	case "c":
		if m.B < 0 || m.B > 2 {
			return
		}
		n := m.N
		if n < 1 {
			n = 1
		}
		if n > 3 {
			n = 3
		}
		for i := 0; i < n; i++ {
			beButton(m.B, true)
			beButton(m.B, false)
		}
	case "s":
		c.wx += m.X
		c.wy += m.Y
		ix, iy := math.Trunc(c.wx), math.Trunc(c.wy)
		c.wx -= ix
		c.wy -= iy
		if ix != 0 || iy != 0 {
			beWheel(int(ix), int(iy))
		}
	case "z":
		if m.D > 0 {
			beZoom(1)
		} else {
			beZoom(-1)
		}
	case "abs":
		if m.X < 0 || m.X > 1 || m.Y < 0 || m.Y > 1 {
			return
		}
		beMoveAbs(m.X, m.Y)
		switch m.C {
		case 1:
			beButton(0, true)
			beButton(0, false)
		case 2:
			beButton(1, true)
			beButton(1, false)
		case 3:
			beButton(0, true)
			beButton(0, false)
			beButton(0, true)
			beButton(0, false)
		}
	case "unblock": // out of an administrator window
		go func() {
			defer guard("unblock")
			c.send(map[string]any{"t": "unblocked", "ok": beUnblock(s.PairURL())})
		}()
	case "k":
		if runtime.GOOS == "windows" && strings.Join(m.K, "+") == "ctrl+shift+esc" {
			go func() {
				defer guard("task manager")
				if err := beTaskManager(); err != nil {
					log.Println("task manager:", err)
					c.send(map[string]any{"t": "say", "s": userMsg(err, "معرفش يفتح مدير المهام.")})
				}
			}()
			return
		}
		n := m.N
		if n < 1 {
			n = 1
		}
		if n > 20 {
			n = 20
		}
		for i := 0; i < n; i++ {
			tapKeys(m.K)
		}
	case "kd":
		if len(m.K) == 1 && beKey(m.K[0], true) {
			c.held[m.K[0]] = true
		}
	case "bg":
		c.bg = m.N == 1
	case "drv":
		c.driveUpdate(m)
	case "padinstall":
		c.padSetup()
	case "gkd": // game buttons (horn, lights...): sent the way games read the keyboard
		if len(m.K) == 1 && beGameKey(m.K[0], true) {
			c.gheld[m.K[0]] = true
		}
	case "gku":
		if len(m.K) == 1 {
			beGameKey(m.K[0], false)
			delete(c.gheld, m.K[0])
		}
	case "ku":
		if len(m.K) == 1 {
			beKey(m.K[0], false)
			delete(c.held, m.K[0])
		}
	case "ch": // one character from a computer's keyboard, held for as long as the key is
		if m.D != 1 {
			if up := c.chars[m.S]; up != nil {
				up()
				delete(c.chars, m.S)
			}
		} else if r := []rune(m.S); len(r) == 1 {
			if up := beCharDown(r[0]); up != nil {
				if c.chars == nil {
					c.chars = map[string]func(){}
				}
				c.chars[m.S] = up
			}
		}
	case "tx":
		if len(m.S) <= 20000 {
			beText(m.S)
		}
	case "clip":
		if m.Op == "get" {
			c.send(map[string]any{"t": "clip", "s": beClipGet()})
		} else if len(m.S) <= 200000 {
			s.mu.Lock()
			s.phoneClip = m.S
			s.mu.Unlock()
			ok := beClipSet(m.S)
			if ok && m.Paste {
				time.Sleep(60 * time.Millisecond)
				tapKeys(pasteKeys)
			}
			if !m.Quiet {
				c.send(map[string]any{"t": "clipok", "ok": ok})
			}
		}
	case "mc":
		s.mediaCmd(m.Op, m.V)
	case "chat":
		if t := strings.TrimSpace(m.S); t != "" && len(t) < 200000 {
			s.postChat(ChatMsg{From: "phone", Dev: c.name, Kind: "text", Text: t})
		}
	case "chatlist":
		c.send(map[string]any{"t": "chatlist", "list": s.chat.since(m.Seq, 200), "full": m.Seq == 0})
	case "chatshot":
		go s.chatScreenshot("phone")
	case "devinfo":
		c.mu.Lock()
		c.batt, c.chg = m.N, m.On
		if m.Op == "pc" {
			c.kind = "pc"
		}
		if m.Name != "" && len(m.Name) < 60 {
			c.model = m.Name
		}
		c.mu.Unlock()
	case "sync":
		s.mu.Lock()
		c.sync = m.On
		s.mu.Unlock()
	case "ls":
		s.handleLs(c, m.Path)
	case "pause":
		bePauseMedia(m.On)
	case "wins":
		c.send(map[string]any{"t": "wins", "list": beWindows()})
	case "focus":
		beFocus(m.H)
	case "winop":
		beWinOp(m.H, m.Op)
	case "pow":
		err := bePower(m.Op, m.After)
		c.send(map[string]any{"t": "powok", "op": m.Op, "after": m.After, "ok": err == nil})
	case "restart": // the program itself, not the computer
		go s.restart(fmt.Sprintf("phone %q", c.name), func(err error) {
			a := map[string]any{"t": "restartok", "ok": err == nil}
			if err != nil {
				a["err"] = userMsg(err, "معرفش يعيد التشغيل.")
			}
			c.send(a)
		})
	case "open":
		u, err := url.Parse(strings.TrimSpace(m.URL))
		if err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" {
			beOpen(u.String())
		}
	case "apps":
		s.mu.Lock()
		if time.Since(s.appsTime) > time.Minute {
			s.mu.Unlock()
			a := beApps()
			s.mu.Lock()
			s.apps, s.appsTime = a, time.Now()
		}
		a := s.apps
		s.mu.Unlock()
		c.send(map[string]any{"t": "apps", "list": a})
	case "launch":
		s.mu.Lock()
		var p string
		if m.I >= 0 && m.I < len(s.apps) {
			p = s.apps[m.I].Path
		}
		s.mu.Unlock()
		if p != "" {
			beOpen(p)
		}
	case "recv":
		os.MkdirAll(beDownloadsDir(), 0o755)
		beOpen(beDownloadsDir())
	case "stats":
		c.send(map[string]any{"t": "stats", "v": beStats()})
	case "shot":
		go func() {
			defer guard("screen capture")
			jpg, info, err := beShot(m.W, m.Q, m.Mon)
			if err != nil {
				c.send(map[string]any{"t": "shot", "err": err.Error()})
				return
			}
			// One mutex-ordered pair: metadata then the JPEG bytes.
			c.send(map[string]any{"t": "shot", "sw": info.SW, "sh": info.SH, "cx": info.CX, "cy": info.CY, "w": info.W, "h": info.H, "mon": info.Mon, "count": info.Count})
			c.ws.Write(opBin, jpg)
		}()
	case "ping":
		c.send(map[string]any{"t": "pong", "n": m.N})
	}
}

func safeName(n string) string {
	n = filepath.Base(strings.ReplaceAll(n, "\\", "/"))
	n = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		return r
	}, n)
	n = strings.Trim(n, " .")
	if n == "" {
		n = "file"
	}
	if len(n) > 150 {
		n = n[len(n)-150:]
	}
	return n
}

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request) {
	cors(w)
	if r.Method == "OPTIONS" {
		return
	}
	if r.Method != "POST" {
		http.Error(w, "POST", 405)
		return
	}
	sid := r.URL.Query().Get("sid")
	okSid := false
	s.mu.Lock()
	for c := range s.clients {
		if c.authed && sid != "" && subtle.ConstantTimeCompare([]byte(c.sid), []byte(sid)) == 1 {
			okSid = true
		}
	}
	s.mu.Unlock()
	if !okSid {
		http.Error(w, "unauthorized", 401)
		return
	}
	dir := beDownloadsDir()
	os.MkdirAll(dir, 0o755)
	name := safeName(r.URL.Query().Get("name"))
	path := filepath.Join(dir, name)
	ext := filepath.Ext(name)
	for i := 2; ; i++ {
		if _, err := os.Stat(path); err != nil {
			break
		}
		path = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), i, ext))
	}
	f, err := os.Create(path)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	n, err := io.Copy(f, http.MaxBytesReader(w, r.Body, 4<<30))
	f.Close()
	if err != nil {
		os.Remove(path)
		http.Error(w, "upload failed", 500)
		return
	}
	dev := "الموبايل"
	s.mu.Lock()
	for c := range s.clients {
		if c.authed && c.sid == sid {
			dev = c.name
		}
	}
	s.mu.Unlock()
	cm := s.postChat(ChatMsg{From: "phone", Dev: dev, Kind: "file", Name: filepath.Base(path), Size: n, Img: isImageName(path), Path: path})
	json.NewEncoder(w).Encode(map[string]any{"ok": true, "name": filepath.Base(path), "size": n, "id": cm.ID})
}

// ---- updates ----

func (s *Server) updateLoop() {
	if !realBackend {
		return
	}
	time.Sleep(20 * time.Second)
	var tried time.Time
	if st, _ := s.upd.get(); st.St == "failed" {
		tried = time.Now() // the update that restarted us did not take: not again right away
	}
	for {
		s.upd.quietCheck()
		_, next := s.upd.get()
		// Install by itself, but never while someone is using the remote.
		if next > 0 && beAutoUpdateOK() && time.Since(tried) > 6*time.Hour {
			for i := 0; i < 360 && s.authedCount() > 0; i++ {
				time.Sleep(10 * time.Second)
			}
			if s.authedCount() == 0 {
				tried = time.Now()
				s.upd.install()
			}
		}
		time.Sleep(time.Hour)
	}
}

func buildNumber() int {
	n := 0
	parts := strings.Split(Version, ".")
	for _, ch := range parts[len(parts)-1] {
		if ch < '0' || ch > '9' {
			return 0
		}
		n = n*10 + int(ch-'0')
	}
	return n
}
