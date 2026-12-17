#!/bin/sh
# Builds "Blicks Design.app" into mac/dist. The app runs the server from this checkout, so it
# builds the web app and server first and records where the checkout is.
#   ./build.sh            build the .app
#   ./build.sh --install  also copy it to ~/Applications and launch it
set -eu

cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
APP="dist/Blicks Design.app"

(cd "$ROOT" && pnpm build)

swift build -c release
BIN="$(swift build -c release --show-bin-path)/BlicksDesign"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/BlicksDesign"
cp Info.plist "$APP/Contents/Info.plist"
cp icon/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
/usr/libexec/PlistBuddy -c "Add :BDRoot string $ROOT" "$APP/Contents/Info.plist"
codesign --force --sign - "$APP" >/dev/null
echo "Built $(pwd)/$APP"

if [ "${1:-}" = "--install" ]; then
	DEST="$HOME/Applications/Blicks Design.app"
	mkdir -p "$HOME/Applications"
	pkill -x BlicksDesign 2>/dev/null || true
	rm -rf "$DEST"
	cp -R "$APP" "$DEST"
	open "$DEST"
	echo "Installed and launched $DEST"
fi
