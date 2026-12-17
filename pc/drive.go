package main

import (
	"math"
	"sync"
	"time"
)

// Driving mode: the phone is held like a steering wheel. It sends the wheel angle
// (-1..1) and the pedals (0..1) many times a second; this loop turns them into
// game input. Keyboard games get the keys pulsed (a key held 70% of the time steers
// about 70%), games with mouse steering (Euro Truck / American Truck) get the mouse
// moved to the wheel position, which is smooth like a real wheel.
type drive struct {
	mu         sync.Mutex
	steer, gas float64
	brake      float64
	mode, keys string
	rng        float64
	last       time.Time
	running    bool
	down       map[string]bool
	mouseAt    float64
}

func driveKeys(set string) (left, right, gas, brake string) {
	if set == "arrows" {
		return "left", "right", "up", "down"
	}
	return "a", "d", "w", "s"
}

func (c *client) driveUpdate(m *msg) {
	if c.drv == nil {
		c.drv = &drive{down: map[string]bool{}}
	}
	d := c.drv
	d.mu.Lock()
	if m.Op == "off" {
		d.last = time.Time{}
		d.mu.Unlock()
		return
	}
	clamp := func(v, lo, hi float64) float64 { return math.Max(lo, math.Min(hi, v)) }
	d.steer, d.gas, d.brake = clamp(m.X, -1, 1), clamp(m.Y, 0, 1), clamp(m.V, 0, 1)
	if m.Op == "mouse" {
		d.mode = "mouse"
	} else {
		d.mode = "kb"
	}
	d.keys = m.S
	d.rng = clamp(float64(m.N), 50, 3000)
	d.last = time.Now()
	start := !d.running
	d.running = true
	d.mu.Unlock()
	if start {
		go d.loop()
	}
}

func (d *drive) set(k string, on bool) {
	if d.down[k] == on {
		return
	}
	if on {
		d.down[k] = true
	} else {
		delete(d.down, k)
	}
	beGameKey(k, on)
}

// stop lets go of everything and centres the mouse wheel again.
func (d *drive) stop() {
	for k := range d.down {
		beGameKey(k, false)
	}
	d.down = map[string]bool{}
	if d.mouseAt != 0 {
		beMove(int(-math.Round(d.mouseAt)), 0)
		d.mouseAt = 0
	}
	d.running = false
}

func (d *drive) loop() {
	const period = 90 * time.Millisecond // one pulse cycle for keyboard steering
	t := time.NewTicker(8 * time.Millisecond)
	defer t.Stop()
	t0 := time.Now()
	for range t.C {
		d.mu.Lock()
		// No word from the phone for a moment (pocketed, locked, Wi-Fi drop): let go of everything.
		if time.Since(d.last) > 600*time.Millisecond {
			d.stop()
			d.mu.Unlock()
			return
		}
		phase := float64(time.Since(t0)%period) / float64(period)
		pulse := func(v float64) bool { return v >= 0.97 || (v > 0.03 && phase < v) }
		l, r, g, b := driveKeys(d.keys)
		// keys from another key set (changed mid-drive) must not stay down
		for k := range d.down {
			if k != l && k != r && k != g && k != b {
				d.set(k, false)
			}
		}
		if d.mode == "mouse" {
			d.set(l, false)
			d.set(r, false)
			target := d.steer * d.rng
			dx := math.Round(target - d.mouseAt)
			if dx != 0 {
				beMove(int(dx), 0)
				d.mouseAt += dx
			}
		} else {
			if d.mouseAt != 0 {
				beMove(int(-math.Round(d.mouseAt)), 0)
				d.mouseAt = 0
			}
			d.set(l, d.steer < 0 && pulse(-d.steer))
			d.set(r, d.steer > 0 && pulse(d.steer))
		}
		d.set(g, pulse(d.gas))
		d.set(b, pulse(d.brake))
		d.mu.Unlock()
	}
}

func (c *client) driveStop() {
	if c.drv == nil {
		return
	}
	c.drv.mu.Lock()
	c.drv.last = time.Time{}
	c.drv.mu.Unlock()
}
