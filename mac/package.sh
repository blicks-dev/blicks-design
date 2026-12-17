#!/bin/sh
# Builds the downloadable app: "Blicks Design.app" with its own Node and server inside, and a DMG
# of it, into mac/dist. Apple silicon only. Ad-hoc signed: there is no Developer ID yet.
#
#   ./package.sh            → mac/dist/Blicks Design.app and mac/dist/Blicks-Design-<version>.dmg
#
# The version is package.json's. The release workflow runs this on a v* tag.
set -eu

cd "$(dirname "$0")"
MAC="$(pwd)"
ROOT="$(cd .. && pwd)"
VERSION="${BLICKS_DESIGN_VERSION:-$(node -p "require('$ROOT/package.json').version")}"
NODE_VERSION="$(cat node-version)"
WORK="$MAC/build"
STAGE="$WORK/stage"
APP="$MAC/dist/Blicks Design.app"
DMG="$MAC/dist/Blicks-Design-$VERSION.dmg"

[ "$(uname -m)" = arm64 ] || { echo "Build on Apple silicon: the bundled agent is arm64." >&2; exit 1; }

echo "→ Blicks Design $VERSION, Node $NODE_VERSION"

# 1. The web app and the server.
(cd "$ROOT" && pnpm build)

# 2. What the server needs at run time, with production dependencies only, as plain folders.
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$ROOT/dist" "$ROOT/agent" "$STAGE/"
mkdir -p "$STAGE/wp"
cp -R "$ROOT/wp/sandbox" "$STAGE/wp/"
cp "$ROOT/package.json" "$ROOT/pnpm-lock.yaml" "$STAGE/"
(cd "$STAGE" && pnpm install --prod --frozen-lockfile --ignore-workspace --config.node-linker=hoisted --config.minimum-release-age=0 >/dev/null)
rm -f "$STAGE/pnpm-lock.yaml"
# Playground ships a PHP build for every version (60 MB each); the sandbox runs one.
PHP="$(sed -n "s/.*'--php', '\([0-9.]*\)'.*/\1/p" "$ROOT/src/daemon/sandbox.ts" | tr . -)"
[ -n "$PHP" ] && [ -d "$STAGE/node_modules/@php-wasm/node-$PHP" ] || { echo "Cannot tell which PHP the sandbox runs." >&2; exit 1; }
find "$STAGE/node_modules/@php-wasm" -maxdepth 1 -name 'node-[0-9]*' ! -name "node-$PHP" -exec rm -rf {} +

# 3. Node itself, checked against nodejs.org's published sums.
CACHE="$WORK/cache"
TARBALL="node-v$NODE_VERSION-darwin-arm64.tar.gz"
mkdir -p "$CACHE"
if [ ! -f "$CACHE/$TARBALL" ]; then
	curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/$TARBALL" -o "$CACHE/$TARBALL.part"
	mv "$CACHE/$TARBALL.part" "$CACHE/$TARBALL"
fi
curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" | grep " $TARBALL\$" > "$CACHE/sum.txt"
(cd "$CACHE" && shasum -a 256 -c sum.txt >/dev/null) || { echo "Node download does not match its checksum." >&2; rm -f "$CACHE/$TARBALL"; exit 1; }
rm -rf "$WORK/node"
mkdir -p "$WORK/node"
tar -xzf "$CACHE/$TARBALL" -C "$WORK/node" --strip-components 1 "node-v$NODE_VERSION-darwin-arm64/bin/node"

# 4. The native app around it.
swift build -c release
BIN="$(swift build -c release --show-bin-path)/BlicksDesign"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/node"
cp "$BIN" "$APP/Contents/MacOS/BlicksDesign"
cp Info.plist "$APP/Contents/Info.plist"
cp icon/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $VERSION" "$APP/Contents/Info.plist"
cp "$WORK/node/bin/node" "$APP/Contents/Resources/node/node"
mv "$STAGE" "$APP/Contents/Resources/app"

# 5. Ad-hoc signatures, innermost first: native modules, the agent's binary, Node, then the app.
find "$APP/Contents/Resources" -type f \( -name "*.node" -o -name "*.dylib" -o -perm -u+x \) -print0 |
	xargs -0 file | grep "Mach-O" | cut -d: -f1 |
	while IFS= read -r f; do codesign --force --sign - "$f" >/dev/null 2>&1 || true; done
codesign --force --sign - "$APP" >/dev/null
codesign --verify --deep "$APP"

# 6. The DMG: the app and a link to Applications.
rm -rf "$WORK/dmg" "$DMG"
mkdir -p "$WORK/dmg"
cp -R "$APP" "$WORK/dmg/"
ln -s /Applications "$WORK/dmg/Applications"
hdiutil create -volname "Blicks Design $VERSION" -srcfolder "$WORK/dmg" -fs APFS -format ULMO "$DMG" >/dev/null
rm -rf "$WORK/dmg"

echo "Built $APP"
echo "Built $DMG ($(du -h "$DMG" | cut -f1))"
