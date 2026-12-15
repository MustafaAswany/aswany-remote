#!/bin/sh
# Local dev build: bundles the phone UI into the PC server.
set -e
cd "$(dirname "$0")"
rm -rf pc/www && cp -r www pc/www
cp assets/icon.ico pc/icon.ico
cd pc && go build -o ../out/aswany-remote-dev . && echo "built out/aswany-remote-dev"
