# Replay Cut: synthetic match rehearsal

Use a local checkout with the project dependencies, demo assets, Playwright Chromium and WebKit, Python 3 with Pillow, FFmpeg 6.1+ with libx264, and ffprobe. Run from the project root. The commands create a new temporary directory and use a private browser context on loopback port 48626. Keep the generated footage and outputs outside the checkout. Use **only the generated pair**: the browser runner makes a deliberately wrong, same-name copy of Angle 1.

```sh
run=$(mktemp -d)
python3 scripts/match-fixture.py "$run/pair"
npm run build -- --base=/replay-cut/ --outDir "$run/web/replay-cut"
node scripts/match-journey.mjs chromium "$run/web" "$run/pair" "$run/chromium"
node scripts/match-journey.mjs webkit "$run/web" "$run/pair" "$run/webkit"
python3 scripts/check-match.py "$run/pair" "$run/chromium" "$run/webkit"
```

Each output directory must be new. Inspect `journey.json` and play `0.mp4`, `88.mp4` and `177.mp4` in each browser's output directory. The three-second highlights cover the opening, midfield and finish. Each switches to the portrait touchline camera at 1 second and back to the grandstand at 2.8 seconds. The last switch is 200 ms before the match ends.

**If a frame is missing or black**, keep the failed output and run a separate instrumented pass:

```sh
node scripts/match-journey.mjs webkit "$run/web" "$run/pair" "$run/traced" --trace
python3 scripts/check-match.py "$run/pair" "$run/traced"
```

The trace adds numeric marker IDs for the fitted source canvas, composite and encoder input. The checker compares them with the decoded download and lists the first observed mismatch for each affected frame (up to five per highlight). A zero ID can indicate an unreadable marker; it does not prove the entire frame is black. A missing measurement also fails the check. Readbacks change timing, so a passing trace cannot clear an earlier failed download or diagnose that earlier run. Keep this probe on synthetic clips only. The app does not run it during normal exports.

**Paused preview just before a switch.** For a separate comparison, probe replay seconds `0.967` and `88.967` after seeking from `0.100` and `88.100`. These are the last Angle 1 pictures before keyframes. Keep the original synthetic pair; make a separate control with a finer MP4 video timescale and the same encoded packets. Use a fresh context for each run. This is not a way to relink an existing save.

```sh
mkdir "$run/control"
cp "$run/pair/b.mp4" "$run/pair/ground-truth.json" "$run/control/"
ffmpeg -nostdin -n -i "$run/pair/a.mp4" -map 0 -c copy -video_track_timescale 15360 -movflags +faststart "$run/control/a.mp4"
node scripts/match-journey.mjs webkit "$run/web" "$run/pair" "$run/original-edge" --near-cut
node scripts/match-journey.mjs webkit "$run/web" "$run/control" "$run/control-edge" --near-cut
python3 scripts/check-match.py "$run/pair" "$run/original-edge" "$run/control-edge"
```

Linux WebKit can display a gray paused image (marker ID 0) instead of IDs 59 and 2699 with the 30-tick original. The checker fails those samples even if both downloads are correct. Compare the two reports; the finer timescale is a diagnostic control, not proof of a Safari fix. A preview mismatch is distinct from a black frame in the downloaded MP4.

**Try the edit manually.** Choose `a.mp4` then `b.mp4`. Auto-sync stops at 60 seconds, so enter `1.000` for Angle 2 offset. Record switches at replay seconds `1`, `2.8`, `89`, `90.8`, `178` and `179.8`, alternating Angle 2 and Angle 1. Set In/Out to `177` and `180`, apply, then play the range and export. The portrait picture should be upright with side bars. Audio should continue from Angle 1. Reopening requires the same two originals.

**Storage and interruption.** The runner pauses the reference video externally, resumes, fills only the fresh context's storage to quota, removes its own padding, and uses **Retry save** without changing the edit. It reopens, holds the wrong decoder's readiness events while selecting the right original, compares save bytes, then exercises Undo and Redo. In real use keep the tab open if saving fails. Free space without deleting this site's data, then retry. If another tab changed the save, resolve that conflict first. Retrying cannot reconstruct history lost by closing a tab.

**Measurement limits.** B starts one second later and its world clock runs 150 ppm faster, accumulating about 27 ms over three minutes. The app uses a fixed offset; this is not drift correction. The checker requires the exact source frame at or before each output timestamp, an uninterrupted 400 Hz carrier, no significant 1100 Hz bleed, and the Angle 1 cue within 10 ms. It reports paused-preview differences separately: millisecond slider rounding and browser seeking can select a neighboring source frame, especially at a 15 fps boundary. A one-frame preview difference is allowed, not exact parity. Browser pauses and gated picker overlap are controlled tests. For real Safari behavior use the [iPhone check](iphone-soccer-check.md) and [private diagnostic notes](iphone-diagnostics.md).
