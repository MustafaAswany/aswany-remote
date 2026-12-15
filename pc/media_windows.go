//go:build windows

package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// The helper reads Windows' "now playing" (the same info the volume flyout shows) through
// PowerShell + WinRT, plus the master volume through Core Audio. It prints one JSON line per
// tick and takes commands on stdin; it exits when our stdin pipe closes.
const mediaPS1 = `$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Collections.Concurrent;
public static class ARIn {
  public static ConcurrentQueue<string> Q = new ConcurrentQueue<string>();
  public static void Start() {
    var t = new Thread(() => { string l; while ((l = Console.In.ReadLine()) != null) Q.Enqueue(l); Environment.Exit(0); });
    t.IsBackground = true; t.Start();
  }
}
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
  int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int clsCtx, int activationParams, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
public static class ARVol {
  static IAudioEndpointVolume V() {
    var e = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
    IMMDevice d = null; Marshal.ThrowExceptionForHR(e.GetDefaultAudioEndpoint(0, 1, out d));
    IAudioEndpointVolume v = null; var id = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, 0, out v)); return v;
  }
  public static int Get() { try { float f = 0; Marshal.ThrowExceptionForHR(V().GetMasterVolumeLevelScalar(out f)); return (int)Math.Round(f * 100); } catch { return -1; } }
  public static bool Muted() { try { bool m = false; Marshal.ThrowExceptionForHR(V().GetMute(out m)); return m; } catch { return false; } }
  public static void Set(int x) { try { V().SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, x)) / 100f, Guid.Empty); } catch { } }
  public static void SetMute(bool x) { try { V().SetMute(x, Guid.Empty); } catch { } }
}
'@
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$AsTaskGen = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + "`" + `1' })[0]
function Await($op, [Type]$type) {
  if ($op -eq $null) { return $null }
  $task = $AsTaskGen.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait(2500)) { return $null }
  return $task.Result
}
$MgrT = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$PropT = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$StreamT = [Windows.Storage.Streams.IRandomAccessStreamWithContentType]
$mgr = $null
try { $mgr = Await ($MgrT::RequestAsync()) $MgrT } catch {}
[ARIn]::Start()
$lastKey = ''; $artN = 0
while ($true) {
  $cmd = $null
  while ([ARIn]::Q.TryDequeue([ref]$cmd)) {
    $a = $cmd.Split(' ')
    $s = $null
    if ($mgr) { try { $s = $mgr.GetCurrentSession() } catch {} }
    try {
      switch ($a[0]) {
        'toggle' { if ($s) { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) } }
        'next'   { if ($s) { $null = Await ($s.TrySkipNextAsync()) ([bool]) } }
        'prev'   { if ($s) { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) } }
        'seek'   { if ($s) { $t = $s.GetTimelineProperties(); $p = $t.Position.TotalSeconds; if ([int]$s.GetPlaybackInfo().PlaybackStatus -eq 4 -and $t.LastUpdatedTime.Year -gt 2000) { $p += ([DateTimeOffset]::Now - $t.LastUpdatedTime).TotalSeconds }; $p = [Math]::Max(0, $p + [double]$a[1]); $null = Await ($s.TryChangePlaybackPositionAsync([long]($p * 10000000))) ([bool]) } }
        'seekto' { if ($s) { $null = Await ($s.TryChangePlaybackPositionAsync([long]([double]$a[1] * 10000000))) ([bool]) } }
        'vol'    { [ARVol]::Set([int]$a[1]); if ([ARVol]::Muted()) { [ARVol]::SetMute($false) } }
        'mute'   { [ARVol]::SetMute(-not [ARVol]::Muted()) }
      }
    } catch {}
  }
  $o = [ordered]@{ st = 'none'; vol = [ARVol]::Get(); muted = [ARVol]::Muted() }
  $s = $null
  if ($mgr) { try { $s = $mgr.GetCurrentSession() } catch {} }
  if ($s) {
    try {
      $pb = $s.GetPlaybackInfo(); $code = [int]$pb.PlaybackStatus
      if ($code -eq 4) { $o.st = 'playing' } elseif ($code -eq 5) { $o.st = 'paused' } else { $o.st = 'stopped' }
      $o.app = $s.SourceAppUserModelId
      $o.canSeek = [bool]$pb.Controls.IsPlaybackPositionEnabled
      $t = $s.GetTimelineProperties()
      $pos = $t.Position.TotalSeconds
      if ($code -eq 4 -and $t.LastUpdatedTime.Year -gt 2000) { $pos += ([DateTimeOffset]::Now - $t.LastUpdatedTime).TotalSeconds }
      $dur = ($t.EndTime - $t.StartTime).TotalSeconds
      if ($dur -gt 0) { $pos = [Math]::Min($pos, $dur) }
      $o.pos = [Math]::Round([Math]::Max(0, $pos), 1); $o.dur = [Math]::Round($dur, 1)
      $p = Await ($s.TryGetMediaPropertiesAsync()) $PropT
      if ($p) {
        $o.title = $p.Title; $o.artist = $p.Artist
        $key = "$($o.app)|$($p.Title)|$($p.Artist)"
        if ($key -ne $lastKey) {
          $lastKey = $key; $art = ''
          if ($p.Thumbnail) {
            try {
              $rs = Await ($p.Thumbnail.OpenReadAsync()) $StreamT
              if ($rs) {
                $ns = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($rs)
                $ms = New-Object System.IO.MemoryStream
                $ns.CopyTo($ms); $ns.Dispose()
                if ($ms.Length -gt 0 -and $ms.Length -lt 900000) { $art = 'data:image/png;base64,' + [Convert]::ToBase64String($ms.ToArray()) }
              }
            } catch {}
          }
          $artN++; $o.art = $art; $o.artN = $artN
        }
      }
    } catch {}
  } else { $lastKey = '' }
  [Console]::Out.WriteLine((ConvertTo-Json $o -Compress))
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 600
}
`

type psLine struct {
	St      string   `json:"st"`
	Title   *string  `json:"title"`
	Artist  *string  `json:"artist"`
	App     string   `json:"app"`
	Pos     float64  `json:"pos"`
	Dur     float64  `json:"dur"`
	Vol     int      `json:"vol"`
	Muted   bool     `json:"muted"`
	CanSeek bool     `json:"canSeek"`
	Art     *string  `json:"art"`
	ArtN    *float64 `json:"artN"`
}

func startMedia(on func(MediaState)) (func(string, float64), func(), error) {
	dir := beConfigDir()
	os.MkdirAll(dir, 0o700)
	script := filepath.Join(dir, "media.ps1")
	if err := os.WriteFile(script, []byte(mediaPS1), 0o600); err != nil {
		return nil, nil, err
	}
	ps := filepath.Join(os.Getenv("SystemRoot"), `System32\WindowsPowerShell\v1.0\powershell.exe`)
	if _, err := os.Stat(ps); err != nil {
		ps = "powershell.exe"
	}
	c := hiddenCmd(ps, "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script)
	stdin, err := c.StdinPipe()
	if err != nil {
		return nil, nil, err
	}
	stdout, err := c.StdoutPipe()
	if err != nil {
		return nil, nil, err
	}
	if err := c.Start(); err != nil {
		return nil, nil, err
	}
	var mu sync.Mutex
	alive := true
	go func() {
		var cur MediaState
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
		for sc.Scan() {
			line := sc.Bytes()
			if len(line) == 0 || line[0] != '{' {
				continue
			}
			var l psLine
			if json.Unmarshal(line, &l) != nil {
				continue
			}
			ms := MediaState{St: l.St, App: l.App, Pos: l.Pos, Dur: l.Dur, Vol: l.Vol, Muted: l.Muted, CanSeek: l.CanSeek}
			if l.St == "none" {
				cur = MediaState{}
			} else {
				if l.Title != nil {
					cur.Title = *l.Title
				}
				if l.Artist != nil {
					cur.Artist = *l.Artist
				}
				ms.Title, ms.Artist = cur.Title, cur.Artist
				if l.ArtN != nil && l.Art != nil {
					ms.Art = *l.Art
					if ms.Art == "" {
						ms.Art = "-" // the new track has no picture
					}
				}
			}
			on(ms)
		}
		mu.Lock()
		alive = false
		mu.Unlock()
		c.Wait()
	}()
	send := func(op string, v float64) {
		mu.Lock()
		ok := alive
		mu.Unlock()
		if !ok {
			return
		}
		io.WriteString(stdin, strings.TrimSpace(fmt.Sprintf("%s %g", op, v))+"\n")
	}
	stop := func() {
		stdin.Close()
		if c.Process != nil {
			c.Process.Kill()
		}
	}
	return send, stop, nil
}
