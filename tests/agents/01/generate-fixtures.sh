#!/bin/sh
# Regenerates synthetic VFR MP4 and WebM fixtures for Assignment 01 tests.
set -eu

OUT_DIR="$(dirname "$0")/fixtures"
mkdir -p "$OUT_DIR"
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

for i in 0 1 2 3 4 5 6 7 8 9; do
  HEX=$(printf '%02x' $((30 + i * 20)))
  ffmpeg -y -v error -f lavfi -i "color=c=0x1020${HEX}:s=160x90:d=0.1" -frames:v 1 "$TMPDIR/f$i.png"
done

cat > "$TMPDIR/vfr.txt" << EOF
file '$TMPDIR/f0.png'
duration 0.04
file '$TMPDIR/f1.png'
duration 0.12
file '$TMPDIR/f2.png'
duration 0.05
file '$TMPDIR/f3.png'
duration 0.20
file '$TMPDIR/f4.png'
duration 0.04
file '$TMPDIR/f5.png'
duration 0.15
file '$TMPDIR/f6.png'
duration 0.08
file '$TMPDIR/f7.png'
duration 0.25
file '$TMPDIR/f8.png'
duration 0.07
file '$TMPDIR/f9.png'
duration 0.10
file '$TMPDIR/f9.png'
EOF

ffmpeg -y -v error -f concat -safe 0 -i "$TMPDIR/vfr.txt" -vsync vfr -pix_fmt yuv420p -c:v libx264 -movflags +faststart "$OUT_DIR/vfr.mp4"
ffmpeg -y -v error -f lavfi -i "testsrc=duration=1.0:size=160x90:rate=10" -c:v libvpx-vp9 -b:v 120k "$OUT_DIR/sample.webm"
# Valid QuickTime ProRes file, unsupported in the Chromium acceptance suite.
ffmpeg -y -v error -f lavfi -i "color=c=blue:s=160x90:d=0.25" -c:v prores_ks -threads 1 "$OUT_DIR/prores.mov"
