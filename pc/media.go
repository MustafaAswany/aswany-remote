package main

import (
	"crypto/sha1"
	"encoding/hex"
	"strings"
	"sync"
	"time"
)

// MediaState is what is playing on the computer right now.
type MediaState struct {
	St      string  `json:"st"` // playing | paused | stopped | idle | none
	Title   string  `json:"title"`
	Artist  string  `json:"artist"`
	App     string  `json:"app"`
	Pos     float64 `json:"pos"`
	Dur     float64 `json:"dur"`
	Vol     int     `json:"vol"`
	Muted   bool    `json:"muted"`
	CanSeek bool    `json:"canSeek"`
	Art     string  `json:"art,omitempty"` // image src (data: or https:), sent only when it changes
	ArtID   string  `json:"artId"`
}

type mediaHub struct {
	mu      sync.Mutex
	state   MediaState
	art     string
	running bool
	cmd     func(op string, v float64)
	stop    func()
	idle    time.Time
}

func artID(src string) string {
	if src == "" {
		return ""
	}
	h := sha1.Sum([]byte(src))
	return hex.EncodeToString(h[:6])
}

func niceApp(id string) string {
	id = strings.TrimSpace(id)
	if i := strings.Index(id, "!"); i > 0 {
		id = id[i+1:]
	}
	id = strings.TrimSuffix(strings.TrimSuffix(id, ".exe"), ".EXE")
	low := strings.ToLower(id)
	known := map[string]string{"chrome": "Chrome", "msedge": "Edge", "spotify": "Spotify", "brave": "Brave", "firefox": "Firefox",
		"microsoft.zunemusic": "Media Player", "microsoft.zunevideo": "Films & TV", "vlc": "VLC", "opera": "Opera", "music": "Music",
		"microsoft.media.player": "Media Player", "applemusic": "Apple Music"}
	for k, v := range known {
		if strings.Contains(low, k) {
			return v
		}
	}
	if j := strings.LastIndexAny(id, `\/.`); j >= 0 && j < len(id)-1 {
		id = id[j+1:]
	}
	return id
}

// ensureMedia starts watching media while at least one phone is connected.
func (s *Server) ensureMedia() {
	h := s.media
	h.mu.Lock()
	defer h.mu.Unlock()
	h.idle = time.Time{}
	if h.running {
		return
	}
	cmd, stop, err := startMedia(func(ms MediaState) { s.onMedia(ms) })
	if err != nil {
		return
	}
	h.running, h.cmd, h.stop = true, cmd, stop
	go s.mediaReaper()
}

func (s *Server) mediaReaper() {
	for {
		time.Sleep(15 * time.Second)
		h := s.media
		n := s.authedCount()
		h.mu.Lock()
		if !h.running {
			h.mu.Unlock()
			return
		}
		if n == 0 {
			if h.idle.IsZero() {
				h.idle = time.Now()
			} else if time.Since(h.idle) > 2*time.Minute {
				h.running = false
				stop := h.stop
				h.mu.Unlock()
				stop()
				return
			}
		} else {
			h.idle = time.Time{}
		}
		h.mu.Unlock()
	}
}

func (s *Server) onMedia(ms MediaState) {
	h := s.media
	h.mu.Lock()
	switch {
	case ms.St == "none", ms.Art == "-":
		h.art = ""
	case ms.Art != "":
		h.art = ms.Art
	}
	ms.Art = ""
	ms.ArtID = artID(h.art)
	ms.App = niceApp(ms.App)
	h.state = ms
	art := h.art
	h.mu.Unlock()
	s.mu.Lock()
	var list []*client
	for c := range s.clients {
		if c.authed {
			list = append(list, c)
		}
	}
	s.mu.Unlock()
	for _, c := range list {
		s.sendMedia(c, ms, art)
	}
}

func (s *Server) sendMedia(c *client, ms MediaState, art string) {
	out := ms
	c.mu.Lock()
	if c.artID != ms.ArtID {
		c.artID = ms.ArtID
		out.Art = art
	}
	c.mu.Unlock()
	c.send(map[string]any{"t": "media", "m": out})
}

func (s *Server) mediaCmd(op string, v float64) {
	h := s.media
	h.mu.Lock()
	cmd := h.cmd
	running := h.running
	h.mu.Unlock()
	if running && cmd != nil {
		cmd(op, v)
		return
	}
	// No helper: fall back to the media keys.
	switch op {
	case "toggle":
		tapKeys([]string{"play"})
	case "next":
		tapKeys([]string{"next"})
	case "prev":
		tapKeys([]string{"prev"})
	case "mute":
		tapKeys([]string{"mute"})
	}
}
