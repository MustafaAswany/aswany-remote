package main

import (
	"fmt"
	"io"
	"net/http"
	"time"
)

func pingLocal(port int) bool {
	cl := http.Client{Timeout: 700 * time.Millisecond}
	r, err := cl.Get(fmt.Sprintf("http://127.0.0.1:%d/ping", port))
	if err != nil {
		return false
	}
	r.Body.Close()
	return r.StatusCode == 200
}

// showRunningCopy asks the copy that is already running to show its window.
func showRunningCopy(port int) {
	cl := http.Client{Timeout: 2 * time.Second}
	r, err := cl.Post(fmt.Sprintf("http://127.0.0.1:%d/api/show", port), "text/plain", nil)
	if err == nil {
		r.Body.Close()
	}
}

func dumpStub(w io.Writer, clear bool) {
	for _, l := range stubLines(clear) {
		fmt.Fprintln(w, l)
	}
}
