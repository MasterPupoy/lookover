#!/bin/sh
set -eu
cd "$(dirname "$0")"

# macOS applies its own mask to the flat 1024px asset.
stylesheet=$(mktemp "${TMPDIR:-/tmp}/lookover-icon.XXXXXX")
trap 'rm -f "$stylesheet"' EXIT
printf '%s\n' '#background { clip-path: none !important; }' > "$stylesheet"
rsvg-convert --stylesheet "$stylesheet" -o icon.png icon.svg

mkdir -p icons
for size in 16 24 32 48; do
  rsvg-convert -o "icons/${size}x${size}.png" "icon-${size}.svg"
done
for size in 64 128 256 512; do
  rsvg-convert -w "$size" -h "$size" -o "icons/${size}x${size}.png" icon.svg
done

# Assemble existing frames rather than scaling the master for the small sizes.
magick icons/16x16.png icons/24x24.png icons/32x32.png icons/48x48.png \
  icons/64x64.png icons/256x256.png -strip icon.ico
