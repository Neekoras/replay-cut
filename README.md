# Replay Cut

Switch between two phone recordings without losing your place. Replay Cut finds where the recordings overlap by comparing their audio. Clips you choose are processed locally in your browser.

## Try it

Requires Node.js 22.12+ (or Node 20.19+) and npm. FFmpeg is needed to prepare the demo and browser test fixtures. Use a browser that can play your clips and decode their audio; H.264/AAC MP4 is tested in Chromium, Firefox, and mobile-emulated WebKit on macOS.

```sh
npm ci
npm run demo   # downloads two excerpts; requires ffmpeg
npm run dev
```

Open the address Vite prints and click **Load demo**. Press **Play**, click either angle (or press **1** / **2**), and drag the timeline to revisit the same moment. For your own footage, choose one file for each angle. Start both phones before a clear shared sound such as a clap, and keep the clips under a minute.

Both angle tiles show live previews as you play or scrub. If auto-sync is close, use the frame buttons to move Angle 2 earlier or later in 1/30-second steps. The viewer stays on the current Angle 1 moment when it still falls inside the shared range.

To make a shareable replay, click **Record cuts** and switch angles as you play or scrub. After **Stop recording**, drag a numbered cut marker between its neighboring switches, or select a saved switch to jump to it and edit its time or camera. The cut's **−1f / +1f** buttons and the arrow keys on a focused marker make smaller adjustments. **Delete cut** removes the selected switch; **Undo** reverts the last cut, range, or speed edit.

To trim the highlight, drag the **In** and **Out** handles, use **I** and **O** to mark the playhead, or enter seconds and select **Apply range**. The viewer's frame buttons or **← / →** step the playhead at 30 fps; the arrow keys on a focused handle move that handle instead. **Play range** stops at Out, and **Loop range** repeats the selection until you stop it. The range does not move or delete saved cuts.

Under **Slow motion**, set the start and end of one section (or copy the current In and Out points), then choose ¾×, ½×, or ¼×. Timeline times still refer to the original footage; the range panel shows the longer output duration. The slowed section lowers the audio pitch along with the speed. **Export MP4** renders the selected range (the full overlap by default) in 720p at 30 fps, with Angle 1 audio throughout. Edits are kept until you replace a clip or leave the page.

The demo uses two different phone recordings from the [Jiku Mobile Video Dataset](https://traces.cs.umass.edu/docs/traces/multimedia/#the-jiku-mobile-video-dataset), by Mukesh Saini, Seshadri Padmanabha Venkatagiri, Wei Tsang Ooi, and Mun Choon Chan ([paper](https://doi.org/10.1145/2483977.2483990)). The fetch script trims and re-encodes 19-second excerpts from `GT_090912_0_1347194274656.mp4` and `GT_090912_3_1347194222172.mp4`. The footage is fetched from the dataset host rather than redistributed in this Git repo.

## How it works

1. **Make comparable audio.** Web Audio decodes both tracks at 8 kHz, and the player mixes each down to mono. A worker uses a 64 ms Hann window every 10 ms and groups FFT magnitudes into six frequency bands. The result describes how loud bass, midrange, and higher frequencies are over time without depending on waveform phase.
2. **Find the best shift.** For each possible lag with sufficient overlap, the worker computes normalized correlation per band and averages the results. It favors matches supported by a longer overlap and rejects weak matches and competing peaks. The manual offset remains available when the audio is missing or ambiguous. The 10 ms search interval is algorithm resolution; it isn't a guarantee of frame-accurate alignment.
3. **Play both recordings on one clock.** An offset of `-2.54` means Angle 2 started about 2.54 seconds before Angle 1, so Angle 2's playback position is `Angle 1 time + 2.54`. The player shows only the shared interval. Both videos play together, Angle 1 supplies the audio, and changing angles changes which video is visible. The player corrects differences in the browsers' playback positions relative to that fixed offset.

### What other tools do

- [Final Cut Pro](https://support.apple.com/guide/final-cut-pro/create-multicam-clips-ver23c764f1/mac) can align by audio, timecode, or markers. [Video-only angle cuts](https://support.apple.com/guide/final-cut-pro/cut-and-switch-camera-angles-ver23c76c9c/mac) preserve the master audio. Replay Cut uses a shared timeline with two browser video elements.
- [Kdenlive](https://docs.kdenlive.org/en/cutting_and_assembling/editing.html#multicam-tool) records angle selections during playback. [Premiere](https://helpx.adobe.com/ie/premiere/desktop/edit-projects/set-up-multi-camera-sequences-for-editing/create-and-edit-a-multi-camera-target-sequence.html) shows the angles simultaneously and lets editors adjust cut boundaries afterward. Replay Cut applies that workflow to two angles and exports a local MP4.
- [Adobe Media Encoder](https://helpx.adobe.com/media-encoder/desktop/encoding-and-exporting/export-settings-reference.html) and [Kdenlive](https://docs.kdenlive.org/en/user_interface/timeline.html#timeline-ruler) use In and Out points to select an export range without altering the edit.
- [align-videos-by-sound](https://github.com/align-videos-by-sound/align-videos-by-sound) uses FFmpeg and SciPy to estimate offsets from recordings of the same event and can build an HTML5 player.
- [ActionCheese Sync](https://github.com/dev-actioncheese/actioncheese-sync#how-it-works) correlates frequency-band onsets, penalizes short overlaps, and refines the match using GCC-PHAT. Replay Cut uses a simpler frequency-band magnitude comparison and a fixed offset, scoped to two short clips.

### Limitations

Auto-sync supports clips up to 60 seconds and 150 MB each. Music with repeated beats, echoes, or cameras far apart can make the audio match ambiguous or shift it slightly away from visual alignment. There is no recording-clock drift estimation. The rendered MP4 can be up to 60 seconds after any slowdown, including when sourced from longer manually aligned clips. Export requires a browser and OS that can encode H.264 and decode the selected footage. When native AAC encoding is unavailable, export loads Mediabunny's local AAC encoder.

```sh
npm test                       # audio matching, shared range, cut timing
npm run demo                   # browser suite uses the two demo excerpts
npx playwright install chromium firefox webkit
npm run test:e2e                # builds and tests the production site
npm run build                   # production site in dist/
```
