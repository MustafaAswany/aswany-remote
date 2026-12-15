package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
)

type outItem struct {
	path string
	name string
	at   time.Time
}

func (s *Server) sidOK(sid string) bool {
	if sid == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for c := range s.clients {
		if c.authed && subtle.ConstantTimeCompare([]byte(c.sid), []byte(sid)) == 1 {
			return true
		}
	}
	return false
}

// hwAddrs lists the MAC addresses of the active network cards (for Wake-on-LAN).
func hwAddrs() []string {
	var out []string
	ifs, _ := net.Interfaces()
	for _, in := range ifs {
		if in.Flags&net.FlagUp == 0 || in.Flags&net.FlagLoopback != 0 || len(in.HardwareAddr) != 6 {
			continue
		}
		addrs, _ := in.Addrs()
		has4 := false
		for _, a := range addrs {
			if ipn, ok := a.(*net.IPNet); ok && ipn.IP.To4() != nil && !ipn.IP.IsLinkLocalUnicast() {
				has4 = true
			}
		}
		if has4 {
			out = append(out, in.HardwareAddr.String())
		}
	}
	return out
}

// clipLoop pushes the PC clipboard to phones that asked for automatic sync.
func (s *Server) clipLoop() {
	last := beClipSeq()
	for {
		time.Sleep(900 * time.Millisecond)
		s.mu.Lock()
		var subs []*client
		for c := range s.clients {
			if c.authed && c.sync {
				subs = append(subs, c)
			}
		}
		fromPhone := s.phoneClip
		s.mu.Unlock()
		seq := beClipSeq()
		if seq == last {
			continue
		}
		last = seq
		if len(subs) == 0 {
			continue
		}
		txt := beClipGet()
		if txt == "" || txt == fromPhone || len(txt) > 100000 {
			continue
		}
		for _, c := range subs {
			c.send(map[string]any{"t": "clipsync", "s": txt})
		}
	}
}

type fsEntry struct {
	N string `json:"n"`
	P string `json:"p"`
	D bool   `json:"d"`
	S int64  `json:"s"`
}

func fsRoots() []fsEntry {
	home, _ := os.UserHomeDir()
	var out []fsEntry
	add := func(name, p string) {
		if fi, err := os.Stat(p); err == nil && fi.IsDir() {
			out = append(out, fsEntry{N: name, P: p, D: true})
		}
	}
	add("سطح المكتب", filepath.Join(home, "Desktop"))
	add("التنزيلات", filepath.Join(home, "Downloads"))
	add("المستندات", filepath.Join(home, "Documents"))
	add("الصور", filepath.Join(home, "Pictures"))
	add("الفيديوهات", filepath.Join(home, map[bool]string{true: "Movies", false: "Videos"}[runtime.GOOS == "darwin"]))
	add("فولدر المستخدم", home)
	if runtime.GOOS == "windows" {
		for d := 'A'; d <= 'Z'; d++ {
			add(string(d)+":", string(d)+`:\`)
		}
	} else {
		add("Volumes", "/Volumes")
	}
	return out
}

func (s *Server) handleLs(c *client, p string) {
	if p == "" {
		c.send(map[string]any{"t": "ls", "path": "", "list": fsRoots()})
		return
	}
	p = filepath.Clean(p)
	if !filepath.IsAbs(p) {
		c.send(map[string]any{"t": "ls", "path": p, "err": "bad path"})
		return
	}
	ents, err := os.ReadDir(p)
	if err != nil {
		c.send(map[string]any{"t": "ls", "path": p, "err": "مش قادر يفتح الفولدر ده"})
		return
	}
	list := []fsEntry{}
	for _, e := range ents {
		n := e.Name()
		if strings.HasPrefix(n, ".") || strings.HasPrefix(n, "$") || strings.EqualFold(n, "desktop.ini") {
			continue
		}
		fe := fsEntry{N: n, P: filepath.Join(p, n), D: e.IsDir()}
		if fi, err := e.Info(); err == nil {
			if fi.Mode()&os.ModeSymlink != 0 {
				if t, err := os.Stat(fe.P); err == nil {
					fe.D = t.IsDir()
					fi = t
				}
			}
			if !fe.D {
				fe.S = fi.Size()
			}
		}
		list = append(list, fe)
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].D != list[j].D {
			return list[i].D
		}
		return strings.ToLower(list[i].N) < strings.ToLower(list[j].N)
	})
	more := false
	if len(list) > 600 {
		list, more = list[:600], true
	}
	parent := filepath.Dir(p)
	if parent == p {
		parent = ""
	}
	c.send(map[string]any{"t": "ls", "path": p, "parent": parent, "list": list, "more": more})
}

func serveAttachment(w http.ResponseWriter, r *http.Request, path, name string) {
	f, err := os.Open(path)
	if err != nil {
		http.Error(w, "not found", 404)
		return
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || fi.IsDir() {
		http.Error(w, "not a file", 400)
		return
	}
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, "", fi.ModTime(), f)
}

// GET /file?sid=&path= — a paired phone downloads a file from the PC.
func (s *Server) handleFile(w http.ResponseWriter, r *http.Request) {
	cors(w)
	if !s.sidOK(r.URL.Query().Get("sid")) {
		http.Error(w, "unauthorized", 401)
		return
	}
	p := filepath.Clean(r.URL.Query().Get("path"))
	if !filepath.IsAbs(p) {
		http.Error(w, "bad path", 400)
		return
	}
	serveAttachment(w, r, p, filepath.Base(p))
}

// POST /api/send?name= (local only) — the PC user sends a file to the connected phones.
func (s *Server) handleSend(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.Error(w, "POST", 405)
		return
	}
	n := s.authedCount()
	w.Header().Set("Content-Type", "application/json")
	if n == 0 {
		io.Copy(io.Discard, r.Body)
		json.NewEncoder(w).Encode(map[string]any{"ok": false, "phones": 0})
		return
	}
	dir := filepath.Join(beConfigDir(), "outbox")
	os.MkdirAll(dir, 0o700)
	// drop files older than a day
	if ents, err := os.ReadDir(dir); err == nil {
		for _, e := range ents {
			if fi, err := e.Info(); err == nil && time.Since(fi.ModTime()) > 24*time.Hour {
				os.Remove(filepath.Join(dir, e.Name()))
			}
		}
	}
	name := safeName(r.URL.Query().Get("name"))
	id := randHex(8)
	path := filepath.Join(dir, id)
	f, err := os.Create(path)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	size, err := io.Copy(f, r.Body)
	f.Close()
	if err != nil {
		os.Remove(path)
		http.Error(w, "failed", 500)
		return
	}
	s.mu.Lock()
	s.outbox[id] = outItem{path: path, name: name, at: time.Now()}
	s.mu.Unlock()
	s.broadcast(map[string]any{"t": "file", "id": id, "name": name, "size": size})
	json.NewEncoder(w).Encode(map[string]any{"ok": true, "phones": n})
}

// GET /dl?sid=&id= — the phone fetches a file the PC sent.
func (s *Server) handleDl(w http.ResponseWriter, r *http.Request) {
	cors(w)
	if !s.sidOK(r.URL.Query().Get("sid")) {
		http.Error(w, "unauthorized", 401)
		return
	}
	s.mu.Lock()
	it, ok := s.outbox[r.URL.Query().Get("id")]
	s.mu.Unlock()
	if !ok {
		http.Error(w, "not found", 404)
		return
	}
	serveAttachment(w, r, it.path, it.name)
}

// /nonce + /cmd: one-shot authenticated commands for the Android widget and call watcher,
// which run without the app's live connection.
func (s *Server) handleNonce(w http.ResponseWriter, r *http.Request) {
	n := randHex(16)
	s.mu.Lock()
	for k, t := range s.nonces {
		if time.Since(t) > time.Minute {
			delete(s.nonces, k)
		}
	}
	if len(s.nonces) < 500 {
		s.nonces[n] = time.Now()
	}
	s.mu.Unlock()
	fmt.Fprint(w, n)
}

func (s *Server) handleCmd(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.Error(w, "POST", 405)
		return
	}
	q := r.URL.Query()
	body, _ := io.ReadAll(io.LimitReader(r.Body, 4096))
	s.mu.Lock()
	t, okN := s.nonces[q.Get("n")]
	delete(s.nonces, q.Get("n"))
	d := s.cfg.Devices[q.Get("id")]
	good := false
	if okN && time.Since(t) < time.Minute && d != nil {
		h := hmac.New(sha256.New, []byte(d.Token))
		h.Write([]byte(q.Get("n") + "\n"))
		h.Write(body)
		good = subtle.ConstantTimeCompare([]byte(hex.EncodeToString(h.Sum(nil))), []byte(q.Get("mac"))) == 1
		if good {
			d.Last = time.Now().Unix()
		}
	}
	s.mu.Unlock()
	if !good {
		http.Error(w, "unauthorized", 401)
		return
	}
	var m msg
	if json.Unmarshal(body, &m) != nil || (m.T != "k" && m.T != "pow" && m.T != "pause") {
		http.Error(w, "bad command", 400)
		return
	}
	s.handle(&client{authed: true, held: map[string]bool{}, btn: map[int]bool{}}, &m)
	fmt.Fprint(w, "ok")
}

func httpDownload(u, path string) error {
	cl := http.Client{Timeout: 10 * time.Minute}
	resp, err := cl.Get(u)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("http %d", resp.StatusCode)
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, resp.Body)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(path)
	}
	return err
}
