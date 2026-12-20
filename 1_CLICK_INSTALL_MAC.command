#!/bin/bash
set -e
cd "$(dirname "$0")"
SRC_DIR="$(pwd)/Copy_Paste_Manual/com.shaga.portfoliorecorder"
DEST_ROOT="$HOME/Library/Application Support/Adobe/CEP/extensions"
DEST_DIR="$DEST_ROOT/com.shaga.portfoliorecorder"

mkdir -p "$DEST_ROOT"
rm -rf "$DEST_DIR"
cp -R "$SRC_DIR" "$DEST_DIR"

HIT_EPR=$(find /Applications -path "*Premiere*MediaIO/systempresets*" -iname "*Adaptive High Bitrate*.epr" 2>/dev/null | head -n 1 || true)
if [ -n "$HIT_EPR" ] && [ -f "$HIT_EPR" ]; then
  cp "$HIT_EPR" "$DEST_DIR/auto_match_h264.epr"
fi

for V in 8 9 10 11 12 13 14 15 16 17; do
  defaults write "com.adobe.CSXS.$V" PlayerDebugMode 1 || true
done

echo "Installed Shaga - Portfolio Recorder -> Window -> Extensions -> Shaga - Portfolio Recorder"
