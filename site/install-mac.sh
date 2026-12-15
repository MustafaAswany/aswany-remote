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
pkill -x AswanyRemote 2>/dev/null || true
sleep 1
rm -rf "$DEST/$APP"
ditto -x -k "$TMP/app.zip" "$DEST"
xattr -dr com.apple.quarantine "$DEST/$APP" 2>/dev/null || true
rm -rf "$TMP"
open "$DEST/$APP"
echo "تمام — Aswany Remote اتثبت في $DEST وشغال (أيقونته فوق جنب الساعة)."
