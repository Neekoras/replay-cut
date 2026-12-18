#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p public/demo
base=https://skulddata.cs.umass.edu/traces/mmsys/2013/jiku/dataset
temporary=$(mktemp -d public/demo/.download.XXXXXX)
trap 'rm -f "$temporary/camera-a.mp4" "$temporary/camera-b.mp4"; rmdir "$temporary"' EXIT

fetch_clip() {
  local source=$1 start=$2 target=$3
  local output="public/demo/$target.mp4"
  if [[ -s "$output" ]]; then
    printf 'Already have %s\n' "$output"
    return
  fi

  printf 'Fetching %s…\n' "$target"
  ffmpeg -nostdin -hide_banner -loglevel error -rw_timeout 15000000 -ss "$start" \
    -i "$base/$source.mp4?replay=1" -t 19 -vf 'scale=960:-2,setsar=1' \
    -c:v libx264 -preset fast -crf 24 -pix_fmt yuv420p -c:a aac \
    -movflags +faststart "$temporary/$target.mp4"
  mv "$temporary/$target.mp4" "$output"
}

fetch_clip GT_090912_0_1347194274656 8 camera-a
fetch_clip GT_090912_3_1347194222172 61 camera-b
