#!/bin/bash
# Real update test on Windows: an "old" copy finds, downloads and installs a "new" one from a
# local site, restarts itself, and says so. Also checks that a stale or broken download is refused,
# that an unseen result does not stop later updates, and that a phone can restart the program.
set -e
ROOT=$(pwd)
W=$(cygpath -m "$RUNNER_TEMP")/updtest; rm -rf "$W"; mkdir -p "$W/app" "$W/site" "$W/cfg"
cd pc
b() { go build -trimpath -ldflags "-H=windowsgui -s -w -X main.Version=1.$1" -o "$2" .; }
b 100 "$W/app/AswanyRemote.exe"; b 101 "$W/site/AswanyRemote.exe"; b 100 "$W/old.exe"; b 102 "$W/next.exe"
cd "$W/site"; python -m http.server 8899 --bind 127.0.0.1 >/dev/null 2>&1 & SITE=$!
export ASWANY_SITE=http://127.0.0.1:8899/ APPDATA=$(cygpath -w "$W/cfg")
info() { curl -s -m 5 http://127.0.0.1:8765/api/info; }
field() { python -c "import sys,json; d=json.load(sys.stdin); print(d['ver'], d['upd']['st'], d['upd'].get('err','').encode('ascii','ignore').decode().strip())" 2>/dev/null || true; }
waitfor() { for i in $(seq 1 ${2:-60}); do s=$(info | field); [ "$s" != "$l" ] && echo "   $s"; l=$s; case "$s" in $1) return 0;; esac; sleep 0.5; done; echo "::error::expected '$1', last '$s'"; cat "$W/cfg/AswanyRemote/log.txt"; exit 1; }
"$W/app/AswanyRemote.exe" --tray & sleep 4
echo "1) nothing newer";        echo '{"build":100,"mac":100}' > "$W/site/version.json"; curl -s -X POST "http://127.0.0.1:8765/api/update?check=1" >/dev/null; waitfor "1.100 latest*"
echo "2) site unreachable";     mv "$W/site/version.json" "$W/v"; curl -s -X POST "http://127.0.0.1:8765/api/update?check=1" >/dev/null; waitfor "1.100 failed*"
echo "3) site still serves the old exe"; echo '{"build":101,"mac":101}' > "$W/site/version.json"; mv "$W/site/AswanyRemote.exe" "$W/new.exe"; cp "$W/old.exe" "$W/site/AswanyRemote.exe"
curl -s -X POST http://127.0.0.1:8765/api/update >/dev/null; waitfor "1.100 failed*"
echo "4) broken download";      head -c 3000000 "$W/new.exe" > "$W/site/AswanyRemote.exe"; curl -s -X POST http://127.0.0.1:8765/api/update >/dev/null; sleep 1; waitfor "1.100 failed*"
echo "5) real update";          cp "$W/new.exe" "$W/site/AswanyRemote.exe"; curl -s -X POST http://127.0.0.1:8765/api/update >/dev/null; waitfor "1.101 done*" 80
echo "6) the next one, with the last result still on screen"; cp "$W/next.exe" "$W/site/AswanyRemote.exe"; echo '{"build":102,"mac":102}' > "$W/site/version.json"; waitfor "1.102 done*" 160
echo "7) restart from the phone"; node "$ROOT/tools/test-restart.mjs" AswanyRemote.exe
cat "$W/cfg/AswanyRemote/log.txt"; ls "$W/app"
taskkill //F //IM AswanyRemote.exe >/dev/null; kill $SITE || true
reg delete 'HKCU\Software\Microsoft\Windows\CurrentVersion\Run' //v AswanyRemote //f >/dev/null 2>&1 || true
echo "update test passed"
