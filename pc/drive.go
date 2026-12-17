package main

import (
	"math"
	"sync"
	"time"
)

// Driving mode: the phone is held like a steering wheel. It sends the wheel angle
// (-1..1) and the pedals (0..1) many times a second; this loop turns them into game input:
//
//	pad   - a virtual Xbox controller: truly analog wheel and pedals (Windows, needs the ViGEm driver)
//	mouse - the mouse is moved to the wheel position (games with mouse steering, e.g. Euro Truck)
//	kb    - keys are pulsed: a key held 70% of the time steers about 70%
type drive struct {
	mu         sync.Mutex
	c          *client
	steer, gas float64
	brake      float64
	mode, keys string
	rng        float64
	btn        int
	last       time.Time
	off        bool
	running    bool
	down       map[string]bool
	mouseAt    float64
	padOn      bool
	padTry     time.Time
	padTold    int // 0 nothing said yet, 1 said "ready", 2 said "missing"
}

func driveKeys(set string) (left, right, gas, brake string) {
	if set == "arrows" {
		return "left", "right", "up", "down"
	}
	return "a", "d", "w", "s"
}

func (c *client) driveUpdate(m *msg) {
	if c.drv == nil {
		c.drv = &drive{down: map[string]bool{}, c: c}
	}
	d := c.drv
	d.mu.Lock()
	if m.Op == "off" {
		d.off = true
		d.mu.Unlock()
		return
	}
	clamp := func(v, lo, hi float64) float64 { return math.Max(lo, math.Min(hi, v)) }
	d.steer, d.gas, d.brake = clamp(m.X, -1, 1), clamp(m.Y, 0, 1), clamp(m.V, 0, 1)
	switch m.Op {
	case "mouse", "pad":
		d.mode = m.Op
	default:
		d.mode = "kb"
	}
	d.keys = m.S
	d.btn = m.B
	d.rng = clamp(float64(m.N), 50, 3000)
	d.last = time.Now()
	d.off = false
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

// neutral lets go of every key, centres the mouse wheel and the controller.
func (d *drive) neutral() {
	for k := range d.down {
		beGameKey(k, false)
	}
	d.down = map[string]bool{}
	if d.mouseAt != 0 {
		beMove(int(-math.Round(d.mouseAt)), 0)
		d.mouseAt = 0
	}
	if d.padOn {
		padUpdate(0, 0, 0, 0, 0)
	}
}

func (d *drive) tell(ok bool) {
	want := 2
	if ok {
		want = 1
	}
	if d.padTold == want {
		return
	}
	d.padTold = want
	go d.c.send(map[string]any{"t": "pad", "ok": ok, "can": padSupported})
}

func (d *drive) loop() {
	const period = 90 * time.Millisecond // one pulse cycle for keyboard steering
	t := time.NewTicker(8 * time.Millisecond)
	defer t.Stop()
	t0 := time.Now()
	for range t.C {
		d.mu.Lock()
		idle := time.Since(d.last)
		// The phone left the driving screen, or has been silent for a minute: unplug and stop.
		if d.off || idle > time.Minute {
			d.neutral()
			if d.padOn {
				padUnplug()
				d.padOn = false
			}
			d.padTold = 0
			d.running = false
			d.mu.Unlock()
			return
		}
		// No word for a moment (pocketed, locked, Wi-Fi hiccup): let go of everything,
		// but keep the controller plugged in so the game does not see it vanish.
		if idle > 600*time.Millisecond {
			d.neutral()
			d.mu.Unlock()
			continue
		}
		if d.mode == "pad" && !d.padOn && time.Since(d.padTry) > 3*time.Second {
			d.padTry = time.Now()
			d.padOn = padPlug()
			d.tell(d.padOn)
		}
		if d.mode != "pad" && d.padOn {
			padUpdate(0, 0, 0, 0, 0)
			padUnplug()
			d.padOn = false
			d.padTold = 0
		}
		phase := float64(time.Since(t0)%period) / float64(period)
		pulse := func(v float64) bool { return v >= 0.97 || (v > 0.03 && phase < v) }
		l, r, g, b := driveKeys(d.keys)
		for k := range d.down { // keys from another key set (changed mid-drive) must not stay down
			if k != l && k != r && k != g && k != b {
				d.set(k, false)
			}
		}
		switch {
		case d.mode == "pad" && d.padOn:
			d.set(l, false)
			d.set(r, false)
			d.set(g, false)
			d.set(b, false)
			var ly int16
			if d.btn&0x10000 != 0 {
				ly = 32767
			}
			padUpdate(uint16(d.btn&0xFFFF), uint8(math.Round(d.brake*255)), uint8(math.Round(d.gas*255)), int16(math.Round(d.steer*32767)), ly)
			d.mu.Unlock()
			continue
		case d.mode == "mouse":
			d.set(l, false)
			d.set(r, false)
			dx := math.Round(d.steer*d.rng - d.mouseAt)
			if dx != 0 {
				beMove(int(dx), 0)
				d.mouseAt += dx
			}
		default: // keyboard, also while the controller driver is missing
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
	c.drv.off = true
	c.drv.mu.Unlock()
}

// padSetup installs the controller driver when the phone asks, then reports back.
func (c *client) padSetup() {
	if !padSupported {
		c.send(map[string]any{"t": "pad", "ok": false, "can": false})
		return
	}
	if padReady() {
		c.send(map[string]any{"t": "pad", "ok": true, "can": true})
		return
	}
	if err := padInstall(); err != nil {
		c.send(map[string]any{"t": "pad", "ok": false, "can": true, "st": "failed"})
		return
	}
	c.send(map[string]any{"t": "pad", "ok": false, "can": true, "st": "installing"})
	go func() {
		for i := 0; i < 90; i++ { // the person has to accept the Windows prompt first
			time.Sleep(2 * time.Second)
			if padReady() {
				if c.drv != nil {
					c.drv.mu.Lock()
					c.drv.padTry = time.Time{}
					c.drv.padTold = 0
					c.drv.mu.Unlock()
				}
				c.send(map[string]any{"t": "pad", "ok": true, "can": true, "st": "installed"})
				return
			}
		}
		c.send(map[string]any{"t": "pad", "ok": false, "can": true, "st": "failed"})
	}()
}
