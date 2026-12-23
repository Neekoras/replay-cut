export function bindVisualSync({ videos, sources, formatTime, frameDuration, onOpen, checkOffset, onApply, onClose }) {
  const dialog = document.querySelector('#visual-sync');
  const trigger = document.querySelector('#align-visually');
  const feedback = dialog.querySelector('#alignment-feedback');
  const apply = dialog.querySelector('#apply-alignment');
  const previewBoth = dialog.querySelector('#preview-both');
  const cancel = dialog.querySelector('#cancel-alignment');
  const frames = [...dialog.querySelectorAll('.alignment-angle')].map((panel, index) => ({
    index,
    get video() { return videos[index]; },
    preview: panel.querySelector('.alignment-frame'),
    canvas: panel.querySelector('canvas'),
    placeholder: panel.querySelector('.alignment-frame span'),
    scrub: panel.querySelector('input[type="range"]'),
    sample: panel.querySelector('input[type="number"]'),
    play: panel.querySelector('[data-sample-play]'),
    zoom: panel.querySelector('[data-sample-zoom]'),
    steps: [...panel.querySelectorAll('[data-step]')],
    time: 0,
    pending: null,
    ready: false,
  }));
  let session = null;
  let playing = null;
  let playbackFrame = null;
  let comparing = null;

  function updateFeedback() {
    if (comparing) return;
    const [reference, candidate] = frames;
    const ready = !playing && reference.ready && candidate.ready;
    const result = ready ? checkOffset(reference.time - candidate.time) : null;
    const message = session.previewError && ready ? session.previewError :
      result?.message ?? (playing ? 'Pause the clip to compare the frames.' : 'Waiting for both frames…');
    apply.disabled = !result?.canApply;
    previewBoth.disabled = apply.disabled;
    for (const frame of frames) frame.play.disabled = !frame.ready && playing !== frame;
    feedback.dataset.blocked = result?.canApply === false;
    if (feedback.textContent !== message) feedback.textContent = message;
  }

  function paintFrame(frame) {
    const { video, canvas, placeholder } = frame;
    if (video.seeking || video.error || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !video.videoWidth || !video.videoHeight) return false;

    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.hidden = false;
    placeholder.hidden = true;
    return true;
  }

  function drawFrame(frame, settled = false) {
    const { video } = frame;
    if (!session || comparing || playing === frame || frame.pending !== null || frame.ready) return;
    const clamped = Math.abs(video.currentTime - frame.time) > 0.002;
    if (clamped && !settled) return;
    if (frame.mark && !clamped && !video.seeking) {
      frame.canvas.getContext('2d').drawImage(frame.mark, 0, 0);
      frame.canvas.hidden = false;
      frame.placeholder.hidden = true;
    } else if (!paintFrame(frame)) return;
    frame.mark = null;
    // If the browser clamps a seek, show the time of the frame it actually decoded.
    if (clamped) setSampleTime(frame, video.currentTime);
    frame.ready = true;
    updateFeedback();
  }

  function setSampleTime(frame, time) {
    const { video, scrub, sample, steps } = frame;
    frame.time = time;
    scrub.value = time;
    scrub.setAttribute('aria-valuetext', `${formatTime(time, 3)} of ${formatTime(video.duration, 3)}`);
    sample.value = time.toFixed(3);
    for (const step of steps) {
      step.disabled = Number(step.dataset.step) < 0 ? time === 0 : time === video.duration;
    }
  }

  function setPlayLabel(frame, label) {
    frame.play.textContent = label;
    frame.play.setAttribute('aria-label', `${label} Angle ${frame.index + 1} sample`);
  }

  function stopSamplePlayback() {
    const frame = playing;
    if (!frame) return;
    playing = null;
    cancelAnimationFrame(playbackFrame);
    const { video } = frame;
    video.pause();
    video.muted = session.muted[frame.index];
    setPlayLabel(frame, 'Play');
    setSampleTime(frame, video.currentTime);
    drawFrame(frame);
    updateFeedback();
  }

  function playSample(frame) {
    if (!session) return;
    const wasPlaying = playing === frame;
    stopSamplePlayback();
    if (wasPlaying || !frame.ready) return;
    const { video } = frame;
    const currentSession = session;
    playing = frame;
    frame.ready = false;
    setPlayLabel(frame, 'Pause');
    updateFeedback();
    video.muted = true;
    if (video.ended) video.currentTime = 0;
    function updateSample() {
      if (paintFrame(frame)) setSampleTime(frame, video.currentTime);
      playbackFrame = requestAnimationFrame(updateSample);
    }
    playbackFrame = requestAnimationFrame(updateSample);
    video.play().catch(() => {
      if (session === currentSession && playing === frame && video.paused) stopSamplePlayback();
    });
  }

  function sampleAt(frame, time, opening = false) {
    if (!session || !Number.isFinite(time)) return;
    if (!opening) session.previewError = '';
    if (playing === frame) stopSamplePlayback();
    const { video, canvas, placeholder } = frame;
    const target = Math.max(0, Math.min(video.duration, time));
    if (target !== frame.time) frame.mark = null;
    if (!opening && target === frame.time) return;
    setSampleTime(frame, target);
    frame.ready = false;
    canvas.hidden = true;
    placeholder.hidden = false;
    placeholder.textContent = opening ? 'Loading frame…' : 'Seeking frame…';
    updateFeedback();

    // Collapse rapid slider input to the latest seek in this paint. Only draw
    // when that seek has settled and the decoder has data for the current time.
    if (frame.pending !== null) return;
    frame.pending = requestAnimationFrame(() => {
      frame.pending = null;
      if (video.currentTime !== frame.time) video.currentTime = frame.time;
      drawFrame(frame, !video.seeking);
    });
  }

  function endComparison(restoreMarks = true) {
    if (!comparing) return;
    const { controller, timer } = comparing;
    comparing = null;
    clearTimeout(timer);
    controller.abort();
    cancelAnimationFrame(playbackFrame);
    previewBoth.textContent = 'Preview both';
    previewBoth.setAttribute('aria-pressed', 'false');
    for (const frame of frames) {
      frame.scrub.disabled = frame.sample.disabled = false;
      if (restoreMarks) sampleAt(frame, frame.time, true);
      else frame.mark = null;
    }
  }

  // Browsers without a WebCodecs decoder can still compare a smaller set of
  // paused frames. Always include the marked pair, even near either boundary.
  async function* nativePairs(steps, signal) {
    for (const step of steps) {
      if (Math.round(step / frameDuration) % 4 !== 0) continue;
      signal.throwIfAborted();
      for (const { video, time } of frames) video.currentTime = time + step;
      do {
        await new Promise(requestAnimationFrame);
        signal.throwIfAborted();
      } while (frames.some(({ video }) => video.seeking || video.readyState < 2));
      if (frames.some(({ video, time }) => Math.abs(video.currentTime - time - step) > frameDuration)) {
        throw new Error('Could not seek both samples');
      }
      yield { step, canvases: frames.map(frame => step === 0 ? frame.mark : frame.video) };
    }
  }

  async function compareFrames(before, after, signal, progress) {
    const steps = [];
    for (let i = -Math.floor(before / frameDuration); i * frameDuration <= after; i++) {
      steps.push(i * frameDuration);
    }
    async function show(pairs, stride) {
      for await (const { step, canvases } of pairs) {
        signal.throwIfAborted();
        progress();
        frames.forEach(({ canvas, sample, time }, i) => {
          canvas.getContext('2d').drawImage(canvases[i], 0, 0, canvas.width, canvas.height);
          sample.value = (time + step).toFixed(3);
        });
        await new Promise(resolve => setTimeout(resolve, 2000 * stride * frameDuration));
      }
    }
    try {
      const { pairedFrames } = await import('./paired-frames.js');
      await show(pairedFrames(sources, frames, steps, signal), 1);
    } catch {
      signal.throwIfAborted();
      await show(nativePairs(steps, signal), 4);
    }
  }

  previewBoth.addEventListener('click', async () => {
    if (comparing) return endComparison();
    const controller = new AbortController();
    comparing = { controller };
    // Bound a stalled decode, not a slow device that is still delivering pairs.
    function progress() {
      clearTimeout(comparing.timer);
      comparing.timer = setTimeout(failed, 8000);
    }
    progress();
    session.previewError = '';
    apply.disabled = true;
    previewBoth.textContent = 'Stop preview';
    previewBoth.setAttribute('aria-pressed', 'true');
    feedback.textContent = 'Previewing both angles in slow motion. Your marks stay fixed.';
    const before = Math.min(0.75, ...frames.map(frame => frame.time));
    const after = Math.min(0.75, ...frames.map(frame => frame.video.duration - frame.time));
    for (const frame of frames) {
      frame.scrub.disabled = frame.sample.disabled = frame.play.disabled = true;
      for (const step of frame.steps) step.disabled = true;
      // A seeked event can precede presentation on WebKit. Preserve the exact
      // pixels the user marked for the return trip.
      frame.mark = frame.canvas.cloneNode();
      frame.mark.getContext('2d').drawImage(frame.canvas, 0, 0);
    }
    try {
      await compareFrames(before, after, controller.signal, progress);
      if (!controller.signal.aborted) endComparison();
    } catch {
      failed();
    }
    function failed() {
      if (controller.signal.aborted) return;
      session.previewError = 'Could not play both angles together. Your marks are unchanged.';
      endComparison();
    }
  });

  function close({ restore = true } = {}) {
    if (!session) return;
    endComparison(false);
    stopSamplePlayback();
    session.controller.abort();
    frames.forEach((frame, index) => {
      if (frame.pending !== null) cancelAnimationFrame(frame.pending);
      frame.pending = null;
      frame.mark = null;
      frame.ready = false;
      const { video } = frame;
      const original = session.times[index];
      if (restore && !video.error && video.currentTime !== original) video.currentTime = original;
    });
    const opener = session.opener;
    session = null;
    if (dialog.open) dialog.close();
    const target = opener.hidden ? document.querySelector('#play') : opener;
    if (!target.disabled) target.focus({ preventScroll: true });
    onClose();
  }

  function open(event) {
    if (session || !onOpen()) return;
    session = {
      opener: event.currentTarget,
      times: videos.map(video => video.currentTime),
      muted: videos.map(video => video.muted),
      controller: new AbortController(),
    };
    const { signal } = session.controller;
    dialog.showModal();
    dialog.scrollTop = 0;
    frames.forEach((frame, index) => {
      const { video, scrub, sample, preview, zoom } = frame;
      preview.dataset.zoom = 'false';
      zoom.setAttribute('aria-pressed', 'false');
      scrub.max = video.duration;
      sample.max = Math.ceil(video.duration * 1000) / 1000;
      for (const event of ['seeked', 'loadeddata', 'canplay']) {
        video.addEventListener(event, () => drawFrame(frame, event === 'seeked'), { signal });
      }
      video.addEventListener('ended', () => { if (playing === frame) stopSamplePlayback(); }, { signal });
      sampleAt(frame, session.times[index], true);
    });
  }
  trigger.addEventListener('click', open);
  document.querySelector('#quick-align').addEventListener('click', open);

  for (const frame of frames) {
    frame.play.addEventListener('click', () => playSample(frame));
    frame.zoom.addEventListener('click', () => {
      const zoomed = frame.zoom.getAttribute('aria-pressed') !== 'true';
      frame.zoom.setAttribute('aria-pressed', zoomed);
      frame.preview.dataset.zoom = zoomed;
    });
    frame.scrub.addEventListener('input', () => sampleAt(frame, frame.scrub.valueAsNumber));
    frame.sample.addEventListener('focus', () => { if (playing === frame) stopSamplePlayback(); });
    const commitSample = () => {
      if (!session) return;
      const value = frame.sample.valueAsNumber;
      if (Number.isFinite(value) && value !== Number(frame.time.toFixed(3))) sampleAt(frame, value);
      frame.sample.value = frame.time.toFixed(3);
    };
    frame.sample.addEventListener('change', commitSample);
    frame.sample.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      commitSample();
    });
    frame.scrub.addEventListener('keydown', event => {
      const { key } = event;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(key)) return;
      event.preventDefault();
      if (key === 'Home' || key === 'End') sampleAt(frame, key === 'Home' ? 0 : frame.video.duration);
      else if (key === 'PageUp' || key === 'PageDown') sampleAt(frame, frame.time + (key === 'PageUp' ? 1 : -1));
      else sampleAt(frame, frame.time + (key === 'ArrowLeft' ? -frameDuration : frameDuration));
    });
    for (const step of frame.steps) {
      step.addEventListener('click', () => sampleAt(frame, frame.time + Number(step.dataset.step) * frameDuration));
    }
  }

  cancel.addEventListener('click', () => close());
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) close(); });
  apply.addEventListener('click', () => {
    if (!session || apply.disabled) return;
    const [reference, candidate] = frames;
    if (onApply(reference.time - candidate.time, reference.time)) close({ restore: false });
    else updateFeedback();
  });

  return { get active() { return session !== null; }, close };
}
