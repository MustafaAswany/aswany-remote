#!/bin/sh
# Aswany Remote — Mac installer: curl -fsSL https://mustafaaswany.github.io/aswany-remote/install-mac.sh | sh
set -e
URL="https://mustafaaswany.github.io/aswany-remote/AswanyRemote-mac.zip"
APP="Aswany Remote.app"
DEST="/Applications"
[ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
TMP=$(mktemp -d)
echo "بينزّل Aswany Remote..."
curl -fL --progress-bar "$URL" -o "$TMP/app.zip"
OLDSIG=$(codesign -dvv "$DEST/$APP" 2>&1 | grep -E "^(Authority|Signature)=" | head -1 || true)
pkill -x AswanyRemote 2>/dev/null || true
sleep 1
rm -rf "$DEST/$APP"
ditto -x -k "$TMP/app.zip" "$DEST"
xattr -dr com.apple.quarantine "$DEST/$APP" 2>/dev/null || true
# Without a stable signature macOS ties its permissions to the old copy: reset so it asks again cleanly.
NEWSIG=$(codesign -dvv "$DEST/$APP" 2>&1 | grep -E "^(Authority|Signature)=" | head -1 || true)
if [ "$OLDSIG" != "$NEWSIG" ] || echo "$NEWSIG" | grep -q "adhoc"; then
  tccutil reset Accessibility com.aswany.remote.mac >/dev/null 2>&1 || true
  tccutil reset ScreenCapture com.aswany.remote.mac >/dev/null 2>&1 || true
  echo "ملحوظة: الماك هيطلب إذن Accessibility تاني — وافق عليه."
fi
rm -rf "$TMP"
open "$DEST/$APP"
echo "تمام — Aswany Remote اتثبت في $DEST وشغال (أيقونته فوق جنب الساعة)."
