# Aswany Remote

Control a Windows PC from an Android phone (or any phone browser) over the local Wi‑Fi.

- `pc/` — Windows tray program (Go, standard library only). Serves the phone UI, handles pairing and input.
- `pc/peers.go`, `pc/local/desk.*` — controlling one computer from another (Mac ↔ Windows).
- `www/` — phone UI (plain HTML/CSS/JS). Bundled into the Android app and also served by the PC.
- `android-native/` — small Capacitor plugin (UDP discovery, volume keys, haptics, clipboard).
- `installer/` — Inno Setup script. `site/` — download page (GitHub Pages).

Every push to `main` builds the Windows installer and the signed APK and publishes them to
https://mustafaaswany.github.io/aswany-remote/

Local dev (any OS): `./build.sh && out/aswany-remote-dev` then open http://127.0.0.1:8765 —
a stub backend records the actions instead of moving the real mouse.

Security: phones must pair once (6‑digit code shown on the PC, or the QR code). Paired phones
authenticate with an HMAC challenge. Traffic is plain HTTP/WebSocket on the local network.
