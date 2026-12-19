export function bindVisualSync({ videos, formatTime, frameDuration, onOpen, checkOffset, onApply, onClose }) {
  const dialog = document.querySelector('#visual-sync');
  const trigger = document.querySelector('#align-visually');
  const feedback = dialog.querySelector('#alignment-feedback');
  const apply = dialog.querySelector('#apply-alignment');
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

  function updateFeedback() {
    const [reference, candidate] = frames;
    const ready = !playing && reference.ready && candidate.ready;
    const result = ready ? checkOffset(reference.time - candidate.time) : null;
    const message = result?.message ?? (playing ? 'Pause the clip to compare the frames.' : 'Waiting for both frames…');
    apply.disabled = !result?.canApply;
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
    if (!session || playing === frame || frame.pending !== null || frame.ready) return;
    const clamped = Math.abs(video.currentTime - frame.time) > 0.002;
    if ((clamped && !settled) || !paintFrame(frame)) return;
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
    if (playing === frame) stopSamplePlayback();
    const { video, canvas, placeholder } = frame;
    const target = Math.max(0, Math.min(video.duration, time));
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

  function close({ restore = true } = {}) {
    if (!session) return;
    stopSamplePlayback();
    session.controller.abort();
    frames.forEach((frame, index) => {
      if (frame.pending !== null) cancelAnimationFrame(frame.pending);
      frame.pending = null;
      frame.ready = false;
      const { video } = frame;
      const original = session.times[index];
      if (restore && !video.error && video.currentTime !== original) video.currentTime = original;
    });
    session = null;
    if (dialog.open) dialog.close();
    if (!trigger.disabled) trigger.focus({ preventScroll: true });
    onClose();
  }

  trigger.addEventListener('click', () => {
    if (session || !onOpen()) return;
    session = {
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
  });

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
