#!/bin/sh
# Rebuilds AppIcon.icns from AppIcon.svg. Run by hand when the SVG changes; the .icns is committed.
set -eu
cd "$(dirname "$0")"
SET="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$SET"
swift render.swift AppIcon.svg "$SET"
iconutil -c icns "$SET" -o AppIcon.icns
echo "Wrote $(pwd)/AppIcon.icns"
