package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"time"
)

// pagesURL is the download site (ASWANY_SITE points tests at a local copy).
var pagesURL = func() string {
	if u := os.Getenv("ASWANY_SITE"); u != "" {
		return u
	}
	return "https://mustafaaswany.github.io/aswany-remote/"
}()

// UpdState is what the window shows about updating, step by step.
//
//	idle, checking, latest, available, downloading, confirm (Windows permission prompt),
//	installing (the program is about to restart), done, failed
type UpdState struct {
	St   string `json:"st"`
	From string `json:"from,omitempty"`
	To   string `json:"to,omitempty"`
	Got  int64  `json:"got,omitempty"`
	Size int64  `json:"size,omitempty"`
	Err  string `json:"err,omitempty"`
}

type updater struct {
	mu   sync.Mutex
	run  sync.Mutex  // one check / update at a time
	busy atomic.Bool // an install was asked for already
	s    UpdState
	next int // newest build on the site, when newer than this one
}

// updAttempt is left on disk while updating, so the copy that starts next can say
// whether the update really took effect.
type updAttempt struct {
	From, To int
	At       int64
}

func updFile() string { return filepath.Join(beConfigDir(), "update.json") }

func verName(n int) string { return "1." + itoa(n) }

func (u *updater) get() (UpdState, int) {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.s, u.next
}

func (u *updater) set(f func(*UpdState)) {
	u.mu.Lock()
	f(&u.s)
	u.mu.Unlock()
}

// userError is a message fit to show as it is.
type userError struct {
	msg string
	err error
}

func (e userError) Error() string { return fmt.Sprintf("%s (%v)", e.msg, e.err) }

func userMsg(err error, or string) string {
	var ue userError
	if errors.As(err, &ue) {
		return ue.msg
	}
	return or
}

// latestBuild asks the site for the newest build that exists for this system.
func latestBuild() (int, error) {
	cl := http.Client{Timeout: 15 * time.Second}
	resp, err := cl.Get(pagesURL + "version.json?t=" + itoa(int(time.Now().Unix())))
	if err != nil {
		return 0, userError{"مش عارف يوصل لموقع التحديث. اتأكد إن الكمبيوتر عليه إنترنت.", err}
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return 0, userError{"موقع التحديث مش بيرد دلوقتي. جرّب بعد شوية.", fmt.Errorf("http %d", resp.StatusCode)}
	}
	var v struct {
		Build int  `json:"build"`
		Mac   *int `json:"mac"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&v); err != nil || v.Build == 0 {
		return 0, userError{"موقع التحديث رد برد مش مفهوم. جرّب بعد شوية.", err}
	}
	if runtime.GOOS == "darwin" && v.Mac != nil {
		return *v.Mac, nil // the Mac copy is sometimes published later than the others
	}
	return v.Build, nil
}

// check looks for a newer version and leaves the answer in the state.
func (u *updater) check() error {
	u.run.Lock()
	defer u.run.Unlock()
	return u.checkLocked()
}

func (u *updater) checkLocked() error {
	u.set(func(s *UpdState) { *s = UpdState{St: "checking"} })
	n, err := latestBuild()
	if err != nil {
		log.Println("update check:", err)
		u.set(func(s *UpdState) {
			*s = UpdState{St: "failed", Err: userMsg(err, "الشيك على التحديث فشل.")}
		})
		return err
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	if n > buildNumber() {
		u.next = n
		u.s = UpdState{St: "available", To: verName(n)}
	} else {
		u.next = 0
		u.s = UpdState{St: "latest"}
	}
	return nil
}

// quietCheck is the hourly look for a newer version. The result of the last update ("done",
// "failed") stays on screen until somebody sees it, but it must not stop the checks: on a computer
// nobody sits at, it would never be dismissed and the program would stay on that version for good.
func (u *updater) quietCheck() {
	u.run.Lock()
	defer u.run.Unlock()
	if st, _ := u.get(); st.St == "done" || st.St == "failed" {
		n, err := latestBuild()
		if err != nil {
			log.Println("update check:", err)
			return
		}
		u.mu.Lock()
		defer u.mu.Unlock()
		if n > buildNumber() {
			u.next = n
			if u.s.St == "done" {
				u.s = UpdState{St: "available", To: verName(n)}
			}
		}
		return
	}
	u.checkLocked()
	if st, _ := u.get(); st.St == "failed" { // a silent background check: no need to alarm anyone
		u.set(func(s *UpdState) { *s = UpdState{St: "idle"} })
	}
}

// install checks, downloads and installs. On success the program restarts, so this
// normally only returns when something went wrong or there was nothing newer.
func (u *updater) install() {
	if !u.busy.CompareAndSwap(false, true) {
		return // already on it
	}
	defer u.busy.Store(false)
	u.run.Lock() // a background check may be finishing
	defer u.run.Unlock()
	if u.checkLocked() != nil {
		return
	}
	_, to := u.get()
	if to == 0 {
		return
	}
	fail := func(err error) {
		os.Remove(updFile())
		log.Println("update to", to, "failed:", err)
		u.set(func(s *UpdState) {
			*s = UpdState{St: "failed", To: verName(to), Err: userMsg(err, "التثبيت ماكملش.")}
		})
		trayNotify("Aswany Remote", "التحديث ماكملش: "+userMsg(err, "افتح البرنامج وجرّب تاني"))
	}
	defer func() {
		if r := recover(); r != nil {
			fail(fmt.Errorf("panic: %v", r))
		}
	}()
	log.Println("updating", Version, "->", verName(to))
	b, _ := json.Marshal(updAttempt{From: buildNumber(), To: to, At: time.Now().Unix()})
	writeFileSafe(updFile(), b)
	u.set(func(s *UpdState) { *s = UpdState{St: "downloading", From: Version, To: verName(to)} })
	step := func(st string) { u.set(func(s *UpdState) { s.St = st }) }
	prog := func(got, size int64) {
		u.set(func(s *UpdState) { s.St, s.Got, s.Size = "downloading", got, size })
	}
	if err := beApplyUpdate(to, prog, step); err != nil {
		fail(err)
		return
	}
	// Whoever replaces us (installer, script) closes this copy. Still here after a while: it did not work.
	for i := 0; i < 180; i++ {
		time.Sleep(time.Second)
		if buildNumber() >= to {
			u.set(func(s *UpdState) { *s = UpdState{St: "done", From: s.From, To: verName(to)} })
			return
		}
	}
	fail(userError{"التثبيت بدأ بس ماكملش. لو ويندوز طلب إذن، لازم توافق عليه.", errors.New("still running the old copy")})
}

// finished is called at start-up: did the update that was in progress take effect?
func (u *updater) finished() string {
	b, err := os.ReadFile(updFile())
	if err != nil {
		return ""
	}
	os.Remove(updFile())
	var a updAttempt
	if json.Unmarshal(b, &a) != nil || time.Since(time.Unix(a.At, 0)) > 24*time.Hour {
		return ""
	}
	if buildNumber() >= a.To {
		log.Println("update finished:", verName(a.From), "->", Version)
		u.set(func(s *UpdState) { *s = UpdState{St: "done", From: verName(a.From), To: Version} })
		return "اتحدّث لنسخة " + Version + " ✓"
	}
	log.Println("update did not take effect, still", Version)
	u.set(func(s *UpdState) {
		*s = UpdState{St: "failed", To: verName(a.To), Err: "البرنامج اتفتح تاني بس لسه على النسخة القديمة."}
	})
	return ""
}

// download saves a file and reports progress; a cut-off download is an error.
func download(u, path string, prog func(got, size int64)) error {
	bad := func(err error) error {
		os.Remove(path)
		return userError{"التنزيل اتقطع. اتأكد من الإنترنت وجرّب تاني.", err}
	}
	cl := http.Client{Timeout: 15 * time.Minute}
	resp, err := cl.Get(u)
	if err != nil {
		return bad(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return userError{"ملف التحديث مش موجود على الموقع دلوقتي. جرّب بعد شوية.", fmt.Errorf("http %d", resp.StatusCode)}
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	var got int64
	buf := make([]byte, 64<<10)
	last := time.Time{}
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, err := f.Write(buf[:n]); err != nil {
				f.Close()
				os.Remove(path)
				return userError{"معرفش يكتب ملف التحديث. ممكن الهارد مليان.", err}
			}
			got += int64(n)
			if time.Since(last) > 100*time.Millisecond {
				last = time.Now()
				prog(got, resp.ContentLength)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			f.Close()
			return bad(rerr)
		}
	}
	if err := f.Close(); err != nil {
		return bad(err)
	}
	if resp.ContentLength > 0 && got != resp.ContentLength {
		return bad(fmt.Errorf("got %d of %d", got, resp.ContentLength))
	}
	prog(got, got)
	return nil
}
