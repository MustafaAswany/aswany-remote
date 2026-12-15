package main

import (
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ChatMsg is one item in the shared phone<->computer conversation.
type ChatMsg struct {
	ID   string `json:"id"`
	From string `json:"from"` // "pc" or "phone"
	Dev  string `json:"dev,omitempty"`
	Kind string `json:"kind"` // "text" or "file"
	Text string `json:"text,omitempty"`
	Name string `json:"name,omitempty"`
	Size int64  `json:"size,omitempty"`
	Img  bool   `json:"img,omitempty"`
	At   int64  `json:"at"`
	Seq  int64  `json:"seq"`
	Path string `json:"path,omitempty"` // stored only, never sent
}

type chatStore struct {
	mu   sync.Mutex
	list []ChatMsg
	seq  int64
	file string
}

const chatKeep = 400

func newChatStore() *chatStore {
	cs := &chatStore{file: filepath.Join(beConfigDir(), "chat.json")}
	if b, err := os.ReadFile(cs.file); err == nil {
		json.Unmarshal(b, &cs.list)
	}
	for _, m := range cs.list {
		if m.Seq > cs.seq {
			cs.seq = m.Seq
		}
	}
	return cs
}

func chatDir() string { return filepath.Join(beConfigDir(), "chat") }

func isImageName(n string) bool {
	switch strings.ToLower(filepath.Ext(n)) {
	case ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp":
		return true
	}
	return false
}

func (m ChatMsg) pub() ChatMsg { m.Path = ""; return m }

func (cs *chatStore) add(m ChatMsg) ChatMsg {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	cs.seq++
	m.Seq = cs.seq
	m.ID = randHex(8)
	m.At = time.Now().Unix()
	cs.list = append(cs.list, m)
	if len(cs.list) > chatKeep {
		for _, old := range cs.list[:len(cs.list)-chatKeep] {
			// files the PC sent live in our own folder: clean them up
			if old.Path != "" && strings.HasPrefix(old.Path, chatDir()) {
				os.Remove(old.Path)
			}
		}
		cs.list = append([]ChatMsg(nil), cs.list[len(cs.list)-chatKeep:]...)
	}
	cs.saveLocked()
	return m
}

func (cs *chatStore) saveLocked() {
	b, _ := json.Marshal(cs.list)
	os.WriteFile(cs.file, b, 0o600)
}

func (cs *chatStore) since(seq int64, limit int) []ChatMsg {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	out := []ChatMsg{}
	for _, m := range cs.list {
		if m.Seq > seq {
			out = append(out, m.pub())
		}
	}
	if len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out
}

func (cs *chatStore) lastSeq() int64 {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	return cs.seq
}

func (cs *chatStore) get(id string) (ChatMsg, bool) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	for _, m := range cs.list {
		if m.ID == id {
			return m, true
		}
	}
	return ChatMsg{}, false
}

func (cs *chatStore) clear() {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	for _, m := range cs.list {
		if m.Path != "" && strings.HasPrefix(m.Path, chatDir()) {
			os.Remove(m.Path)
		}
	}
	cs.list = nil
	cs.saveLocked()
}

// postChat stores a message and tells every phone and the PC window about it.
func (s *Server) postChat(m ChatMsg) ChatMsg {
	m = s.chat.add(m)
	s.broadcast(map[string]any{"t": "chatmsg", "m": m.pub()})
	if m.From == "phone" {
		what := m.Text
		if m.Kind == "file" {
			what = "📎 " + m.Name
		}
		if len([]rune(what)) > 80 {
			what = string([]rune(what)[:80]) + "…"
		}
		go trayNotify("من "+m.Dev, what)
	}
	return m
}

func serveChatFile(w http.ResponseWriter, r *http.Request, m ChatMsg) {
	f, err := os.Open(m.Path)
	if err != nil {
		http.Error(w, "الملف اتمسح من الكمبيوتر", 404)
		return
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || fi.IsDir() {
		http.Error(w, "not a file", 400)
		return
	}
	ct := mime.TypeByExtension(strings.ToLower(filepath.Ext(m.Name)))
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	disp := "inline"
	if r.URL.Query().Get("dl") != "" {
		disp = "attachment"
	}
	w.Header().Set("Content-Disposition", disp+"; filename*=UTF-8''"+strings.ReplaceAll(urlPathEscape(m.Name), "+", "%20"))
	w.Header().Set("Cache-Control", "private, max-age=86400")
	http.ServeContent(w, r, "", fi.ModTime(), f)
}

func urlPathEscape(s string) string {
	var b strings.Builder
	for _, c := range []byte(s) {
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || strings.IndexByte("-_.~", c) >= 0 {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// GET /chatfile?sid=&id= — phones load images and download files from the chat.
func (s *Server) handleChatFile(w http.ResponseWriter, r *http.Request) {
	cors(w)
	if !s.sidOK(r.URL.Query().Get("sid")) {
		http.Error(w, "unauthorized", 401)
		return
	}
	m, ok := s.chat.get(r.URL.Query().Get("id"))
	if !ok || m.Kind != "file" {
		http.Error(w, "not found", 404)
		return
	}
	serveChatFile(w, r, m)
}

// /api/chat… — the PC window (local only).
func (s *Server) handleChatAPI(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	switch r.URL.Path {
	case "/api/chat":
		since, _ := strconv.ParseInt(q.Get("since"), 10, 64)
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"list": s.chat.since(since, 200)})
	case "/api/chat/file":
		if r.Method == "GET" {
			if m, ok := s.chat.get(q.Get("id")); ok && m.Kind == "file" {
				serveChatFile(w, r, m)
				return
			}
			http.Error(w, "not found", 404)
			return
		}
		os.MkdirAll(chatDir(), 0o700)
		name := safeName(q.Get("name"))
		path := filepath.Join(chatDir(), randHex(6)+"-"+name)
		f, err := os.Create(path)
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		n, err := io.Copy(f, r.Body)
		f.Close()
		if err != nil {
			os.Remove(path)
			http.Error(w, "failed", 500)
			return
		}
		m := s.postChat(ChatMsg{From: "pc", Kind: "file", Name: name, Size: n, Img: isImageName(name), Path: path})
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(m.pub())
	case "/api/chat/text":
		b, _ := io.ReadAll(io.LimitReader(r.Body, 200000))
		t := strings.TrimSpace(string(b))
		if t == "" {
			http.Error(w, "empty", 400)
			return
		}
		m := s.postChat(ChatMsg{From: "pc", Kind: "text", Text: t})
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(m.pub())
	case "/api/chat/open", "/api/chat/reveal":
		m, ok := s.chat.get(q.Get("id"))
		if !ok || m.Path == "" {
			http.Error(w, "not found", 404)
			return
		}
		if r.URL.Path == "/api/chat/open" {
			beOpen(m.Path)
		} else {
			beReveal(m.Path)
		}
		fmt.Fprint(w, "{}")
	case "/api/chat/shot":
		s.chatScreenshot("pc")
		fmt.Fprint(w, "{}")
	case "/api/chat/clear":
		s.chat.clear()
		s.broadcast(map[string]any{"t": "chatclear"})
		fmt.Fprint(w, "{}")
	default:
		http.Error(w, "not found", 404)
	}
}

// chatScreenshot puts a full-size picture of the PC screen into the chat.
func (s *Server) chatScreenshot(by string) {
	jpg, _, err := beShot(3840, 90, 0)
	if err != nil {
		s.postChat(ChatMsg{From: "pc", Kind: "text", Text: "⚠️ " + err.Error()})
		return
	}
	os.MkdirAll(chatDir(), 0o700)
	name := "Screenshot " + time.Now().Format("2006-01-02 15.04.05") + ".jpg"
	path := filepath.Join(chatDir(), randHex(6)+"-"+name)
	if os.WriteFile(path, jpg, 0o600) != nil {
		return
	}
	s.postChat(ChatMsg{From: "pc", Kind: "file", Name: name, Size: int64(len(jpg)), Img: true, Path: path})
}
