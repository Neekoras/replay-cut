# Replay Cut

Switch between two phone recordings without losing your place. Replay Cut lines up the recordings by sound or by sight. Clips you choose are processed locally in your browser.

## Try it

Requires Node.js 22.12+ (or Node 20.19+) and npm. FFmpeg is needed to prepare the demo and browser test fixtures. Use a browser that can play your clips and decode their audio; H.264/AAC MP4 is tested in Chromium, Firefox, and mobile-emulated WebKit on macOS.

```sh
npm ci
npm run demo   # downloads two excerpts; requires ffmpeg
npm run dev
```

Open the address Vite prints and click **Load demo**. Press **Play**, click either angle (or press **1** / **2**), and drag the timeline to revisit the same moment. For your own footage, choose one file for each angle. Start both phones before a clear shared sound such as a clap, and keep the clips under a minute.

Choose either angle first in the viewer. Put the recording with the sound you want in **Angle 1**. Once both clips load, use **Camera angles** to replace either clip.

Replay Cut checks that a new clip can decode a video frame before replacing the current angle. To recover an existing edit, choose the same unchanged original from local storage. For a new project, try an H.264 MP4 if the clip won't open. You can keep playing or editing the current replay, and any finished MP4 is still available to download. A new pair syncs automatically unless it has a saved edit. **Load demo** replaces both angles together only if both demo clips load.

If replacing a clip or loading the demo would discard edits, manual alignment, an active export, or an MP4 download link, Replay Cut asks first. Choose **Cancel** to keep the current replay.

Both angle tiles show live previews as you play or scrub. If auto-sync is close, use the frame buttons to move Angle 2 earlier or later in 1/30-second steps. The viewer stays on the current Angle 1 moment when it still falls inside the shared range.

When both tracks decode within the auto-sync limits, the timeline shows Angle 1 audio above Angle 2. Look for the same clap or other sharp sound in both rows. The rows show the shared interval and scale loudness independently. Tap or drag to scrub, or focus the timeline and use Left/Right for one-frame steps. Home and End jump to the overlap boundaries.

If audio is unclear or the replay has no shared playback, choose **Align visually**. On narrow screens, a shortcut appears just below the preview when the initial audio sync can't match the clips.

Play or scrub each clip independently, or enter its sample time in seconds. Pause on an event both angles captured, such as a ball touching a foot. Use **2×** to magnify the center of either frame. On a slider, **Page Up / Page Down** jump one second and **← / →** step by 1/30 s, just like the step buttons. Clips with different frame rates can show the same source frame more than once. **Apply alignment** lines up the paused samples and parks the replay at the selected Angle 1 moment. **Cancel** or **Esc** returns to your edit and original playhead, paused.

Changing alignment keeps cuts, custom range boundaries, slow motion, and Undo history on their original Angle 1 moments. If an alignment would put any of those moments outside the new shared playback, Replay Cut keeps the existing alignment and edits. The default untrimmed range follows the new overlap.

**Preview both** shows the two angles in slow motion from up to ¾ second before your marks to ¾ second after. Stop or let it finish to return to the same marks. **Restore previous offset** steps back through alignment changes separately from timeline edits, including after reopening a save with history. If the previous overlap would cut off a saved edit or Undo step, Replay Cut keeps the current alignment.

Auto-sync checks for matching sound outside the loudest shared event and looks for conflicting timing in the two halves. A single impact or sparse audio may need visual alignment. An uncertain retry leaves the current offset in place.

**Redo** restores a cut, range or speed edit after Undo. A new timeline edit or clip replacement clears Redo. After realignment, you can still redo steps at their original Angle 1 moments up to the first step outside the new overlap. Restore an alignment that includes that step to make it available again.

Undo and Redo keep unapplied values in other panels. For example, undoing a saved cut keeps the Out point you just typed. If a history step would replace unsaved values in the same panel, choose Cancel to keep editing without moving through history.

To make a shareable replay, click **Record cuts** and switch angles as you play or scrub. After **Stop recording**, drag a numbered cut marker between its neighboring switches, or select a saved switch to jump to it and edit its time or camera. The cut's **−1f / +1f** buttons and the arrow keys on a focused marker make smaller adjustments. **Delete cut** removes the selected switch; **Undo** reverts the last cut, range, or speed edit.

To trim the highlight, drag the **In** and **Out** handles, select **Mark In** or **Mark Out** by the viewer (or press **I** or **O**), or enter seconds and select **Apply range**. The viewer's frame buttons or **← / →** step the playhead at 30 fps; the arrow keys on a focused handle move that handle instead. **Play range** stops at Out, and **Loop range** repeats the selection until you stop it. The range does not move or delete saved cuts.

Under **Slow motion**, set the start and end of one section (or copy the current In and Out points), then choose ¾×, ½×, or ¼×. Timeline times still refer to the original footage; the range panel shows the longer output duration. The slowed section lowers the audio pitch along with the speed. **Export MP4** renders the selected range (the full overlap by default) in 720p at 30 fps, with Angle 1 audio throughout. Edits are kept until you replace a clip or leave the page.

The demo uses two different phone recordings from the [Jiku Mobile Video Dataset](https://traces.cs.umass.edu/docs/traces/multimedia/#the-jiku-mobile-video-dataset), by Mukesh Saini, Seshadri Padmanabha Venkatagiri, Wei Tsang Ooi, and Mun Choon Chan ([paper](https://doi.org/10.1145/2483977.2483990)). The fetch script trims and re-encodes 19-second excerpts from `GT_090912_0_1347194274656.mp4` and `GT_090912_3_1347194222172.mp4`. The footage is fetched from the dataset host rather than redistributed in this Git repo.

Before exporting, check the starting angle and duration beside **Export MP4**. Previewing a camera alone does not change the saved edit. While rendering, progress appears beside **Cancel export**. Cancel before changing the alignment. When the file is ready, choose **Download MP4** to save it.

Once both clips load, Replay Cut checks whether the browser can encode 720p H.264 video. A warning lets you switch devices before editing. You can still preview clips. This check does not guarantee that your particular files or audio tracks can be decoded for export.

After rendering, **Watch MP4** plays the same local file offered by **Download MP4**. Close the player to return to editing. Changing the edit clears the previous export.

Each completed render gets a suggested MP4 name with the UTC render time, not the names of your recordings. Downloading the same render again suggests the same name. If you cancel a repeat render of the unchanged edit, its previous file stays available. Your browser decides where to save it.

**Mute** affects the editor preview only. Select **Export without audio** for a video-only MP4. Changing this setting clears the old Watch and Download links. Your choice stays in effect for other clips in this tab. Watch uses the exported file and its own playback volume.

Export uses the applied range and slow motion and the saved camera switches. A reminder beside Export lists any Apply or Save buttons still needed. Watch and Download use the last completed export.

Selecting the same switch keeps its unsaved fields. When a cut has unsaved changes, selecting another switch, moving a saved switch or deleting it asks before discarding them. The one-frame buttons move the saved time; use **Save cut** to apply typed changes first.

If the browser cannot process Angle 1 audio or load the AAC encoder, export stops. To keep the video without sound, select **Export without audio** and export again. This never happens automatically after an audio error.

Canceling while the export tools load returns control to the editor. The browser may finish loading those tools in the background. A canceled export cannot publish a file.

Retrying **Auto-sync** keeps unapplied range, slow-motion and cut fields if the match fails or the overlap stays the same. If automatic or manual alignment changes the overlap, cancel the discard prompt to keep editing on the current timeline. Unapplied edits also trigger a warning before clip replacement and a request for the browser to warn before leaving. Browsers may skip that warning, especially on phones.

For local clips in WebKit, Replay Cut requests metadata first and tests a short seek and return before accepting the clip. If this check fails during replacement, the original clip stays in the editor.

If a loaded clip stops decoding, you can still watch and download the last completed MP4. Replacing clips removes the old download link.

**MP4 frame** defaults to Landscape (16:9, 1280×720). Choose Portrait (9:16, 720×1280) for vertical playback. Both settings keep the whole picture and add black bars when a camera's shape differs. The editor stays wide; **Watch MP4** shows the exported frame. Changing the frame removes any previous download. The choice stays in effect when you replace clips on the same page.

## How it works

If Replay Cut detects that the Angle 1 MP4 or MOV has no audio track, it warns that the export will be silent. You can still align visually and export. A track containing silence is different from a missing track and does not trigger this warning.

1. **Make comparable audio.** The player decodes each track, mixes it to mono, and resamples to 8 kHz. When an MP4 or MOV audio track starts late, it places decoded audio at its original timestamps so the leading gap stays in sync. A worker uses a 64 ms Hann window every 10 ms and groups FFT magnitudes into six frequency bands. The result describes how loud bass, midrange, and higher frequencies are over time without depending on waveform phase.
2. **Find the best shift.** For each possible lag with sufficient overlap, the worker computes normalized correlation per band and averages the results. It favors matches supported by a longer overlap and rejects weak matches and competing peaks. The manual offset remains available when the audio is missing or ambiguous. The 10 ms search interval is algorithm resolution; it isn't a guarantee of frame-accurate alignment.
3. **Play both recordings on one clock.** An offset of `-2.54` means Angle 2 started about 2.54 seconds before Angle 1, so Angle 2's playback position is `Angle 1 time + 2.54`. The player shows only the shared interval. Both videos play together, Angle 1 supplies the audio, and changing angles changes which video is visible. The player corrects differences in the browsers' playback positions relative to that fixed offset.

## Resume an edit

1. Reopen Replay Cut in the same browser profile. Under **Resume a saved edit**, find the filenames for **Angle 1** and **Angle 2**. For a demo edit, select **Reload demo**.
2. Choose each original recording for the angle shown. If one says **Matched**, leave it in place. If several edits share that clip, choose the other filename from the pair you want.
3. If a playable clip says **Doesn’t match**, use **Replace Angle 1** or **Replace Angle 2** for that clip. Replay Cut checks name, size, modification time and duration, not file contents. A renamed or modified file may not match. Reversed angles are a different edit.
4. Look for **Edit restored**. Check the alignment, switches, range and slow motion before exporting. Apply any pending fields. If **Redo** is unavailable because a switch falls outside the overlap, restoring a previous offset that includes it can make it available again.

Keep the original recordings and download the finished MP4 before leaving. Browser storage holds file metadata, edit and MP4 settings, pending fields, Undo/Redo and alignment history. It does not contain the recordings or rendered MP4s. If space runs low, Replay Cut may save only the current edit and warn that history could not be saved. Confirming replacement with the same pair already open starts over.

If you see **Retry save**, keep the tab open. Free space without clearing this site's data, then retry. Look for **Edit saved in this browser** without a history warning before closing. Retry saves the current edit and its history without adding an Undo step. It cannot restore history already lost when a tab closed.

**Forget saved edit** removes the current pair's save while keeping the editor open. Changing the edit saves it again. Clearing site data removes all saved edits. If storage is unavailable or another tab changes the save, keep the tab open and download your work.

For a rejected original, use the [local diagnostic codes](docs/iphone-diagnostics.md). To test editing without personal footage, follow the [synthetic match rehearsal](docs/match-rehearsal.md).

### What other tools do

- [Final Cut Pro](https://support.apple.com/guide/final-cut-pro/create-multicam-clips-ver23c764f1/mac) can align by audio, timecode, or markers. Its [angle editor](https://support.apple.com/guide/final-cut-pro/sync-and-adjust-camera-angles-ver23c76b1a/mac) shows a reference and another camera for comparison, and [video-only angle cuts](https://support.apple.com/guide/final-cut-pro/cut-and-switch-camera-angles-ver23c76c9c/mac) preserve the master audio. Replay Cut uses a shared timeline with two browser video elements.
- [Kdenlive](https://docs.kdenlive.org/en/cutting_and_assembling/editing.html#multicam-tool) records angle selections during playback. [Premiere](https://helpx.adobe.com/ie/premiere/desktop/edit-projects/set-up-multi-camera-sequences-for-editing/create-and-edit-a-multi-camera-target-sequence.html) shows the angles simultaneously and lets editors adjust cut boundaries afterward. Replay Cut applies that workflow to two angles and exports a local MP4.
- [Adobe Media Encoder](https://helpx.adobe.com/media-encoder/desktop/encoding-and-exporting/export-settings-reference.html) and [Kdenlive](https://docs.kdenlive.org/en/user_interface/timeline.html#timeline-ruler) use In and Out points to select an export range without altering the edit.
- [align-videos-by-sound](https://github.com/align-videos-by-sound/align-videos-by-sound) uses FFmpeg and SciPy to estimate offsets from recordings of the same event and can build an HTML5 player.
- [ActionCheese Sync](https://github.com/dev-actioncheese/actioncheese-sync#how-it-works) correlates frequency-band onsets, penalizes short overlaps, and refines the match using GCC-PHAT. Replay Cut uses a simpler frequency-band magnitude comparison and a fixed offset, scoped to two short clips.

### Limitations

Auto-sync supports clips up to 60 seconds and 150 MB each. Music with repeated beats, echoes, or cameras far apart can make the audio match ambiguous or shift it slightly away from visual alignment. There is no recording-clock drift estimation. The rendered MP4 can be up to 60 seconds after any slowdown, including when sourced from longer manually aligned clips. Export requires a browser and OS that can encode H.264 and decode the selected footage. For exports with audio, Replay Cut loads Mediabunny's local AAC encoder to keep audio packet timestamps consistent across browsers.

Local MP4 and MOV clips with a shared lead-in before their first audio or video packet are rebased to zero by copying their compressed tracks in memory (up to 64 MiB per input and output). Presentation timestamps shift together and the time between track starts is preserved. The copy is refused if it would expose media outside a source edit. Already-zero-origin clips, other containers, and the built-in demo keep their original files. Complex edit lists and subtitle or other non-audio/video tracks are outside this normalization path.

Some browsers cannot seek to picture before both tracks have started. Replay Cut rejects MP4/MOV clips with late-starting tracks on WebKit when the gap can make early seeks unreliable. If your clip fails this check, re-export it as H.264 MP4 with both tracks starting at zero; fill any deliberate audio delay with silence. If matching cannot decode the audio, use visual alignment.

## Testing

```sh
npm test                       # audio matching, shared range, cut timing
npm run demo                   # browser suite uses the two demo excerpts
npx playwright install chromium firefox webkit
npm run test:e2e                # builds and tests the production site
npx playwright test recovery waveform --workers=1  # reopen, storage failure, scrub and two-clock progress
npm run build                   # production site in dist/
```

To check recovery and downloaded MP4s with the demo files and browsers installed, put `ffmpeg` and `ffprobe` on your PATH and run:

```sh
npx playwright test e2e/relink.spec.js e2e/history-recovery.spec.js e2e/recovery-export.spec.js --project=chromium --project=mobile-webkit --workers=1
```

The export checks generate 24 and 50 fps clips, reopen the edit and decode the downloads. Each two-second video must have 60 frames at 30 fps, flashes starting at frames 15 and 45 and a camera switch at frame 30 (counting from zero). Angle 1 audio must change tone at 0.75 seconds and continue through the switch. The silent version must have no audio track. Mobile WebKit uses device emulation.
