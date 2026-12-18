import './style.css';
import { SAMPLE_RATE, sharedRange } from './sync.js';
import { angleAt, insertCut } from './cuts.js';

const get = selector => document.querySelector(selector);
const a = get('#video-a');
const b = get('#video-b');
const screen = get('.screen');
const empty = get('#empty');
const viewLabel = get('#view-label');
const angles = [...document.querySelectorAll('.angle')];
const play = get('#play');
const sound = get('#sound');
const timeline = get('#timeline');
const time = get('#time');
const offsetInput = get('#offset');
const status = get('#status');
const sync = get('#sync');
const demo = get('#demo');
const credit = get('#credit');
const record = get('#record');
const preview = get('#preview');
const undo = get('#undo');
const exportButton = get('#export');
const download = get('#download');
const cutList = get('#cut-list');
const cutCount = get('#cut-count');
const editHint = get('#edit-hint');
const exportStatus = get('#export-status');
const sources = [null, null];
const videos = [a, b];
const maxAutoDuration = 60;

let offset = 0;
let range = { start: 0, end: 0 };
let operation = null;
let frame = 0;
let playback = 0;
let cuts = [];
let history = [];
let recording = false;
let previewing = false;
let exportJob = null;

const clipsReady = () => sources.every(source => source?.ready);
const hasOverlap = () => clipsReady() && range.end - range.start >= 0.05;
const replayDuration = () => hasOverlap() ? range.end - range.start : 0;
const replayPosition = () => Math.max(0, Math.min(replayDuration(), a.currentTime - range.start));
const exportLimit = 60;

function formatTime(seconds) {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

function refreshTime() {
  const duration = replayDuration();
  const position = replayPosition();
  timeline.value = position;
  time.textContent = `${formatTime(position)} / ${formatTime(duration)}`;
  if (previewing) showAngle(angleAt(cuts, position));
}

function showAngle(index) {
  if (Number(screen.dataset.angle) === index) return;
  screen.dataset.angle = index;
  viewLabel.textContent = `Angle ${index + 1}`;
  angles.forEach((angle, i) => angle.querySelector('.cut').setAttribute('aria-pressed', i === index));
}

function chooseAngle(index) {
  if (!hasOverlap()) return;
  if (recording) {
    const position = Math.round(replayPosition() * 1000) / 1000;
    if (position < replayDuration() - 1 / 30) {
      const updated = insertCut(cuts, position, index);
      if (updated !== cuts) {
        history.push(cuts);
        cuts = updated;
        clearDownload();
        renderCuts();
      }
    }
  } else {
    previewing = false;
  }
  showAngle(index);
  refreshEdit();
}

function announceExport(message) {
  exportStatus.hidden = !message;
  exportStatus.textContent = message;
}

function clearDownload() {
  if (download.hasAttribute('href')) URL.revokeObjectURL(download.href);
  download.removeAttribute('href');
  download.hidden = true;
  if (!exportJob) announceExport('');
}

function refreshEdit() {
  const ready = hasOverlap() && !operation && !exportJob;
  record.disabled = !ready;
  preview.disabled = !ready || !cuts.length || recording;
  undo.disabled = !ready || !history.length;
  exportButton.disabled = !exportJob && (!ready || replayDuration() > exportLimit || recording);
  exportButton.textContent = exportJob ? 'Cancel export' : 'Export MP4';
  record.textContent = recording ? 'Stop recording' : 'Record cuts';
  record.setAttribute('aria-pressed', recording);
  preview.setAttribute('aria-pressed', previewing);
  editHint.textContent = recording ? 'Choose an angle or press 1 or 2 to save a switch here.'
    : replayDuration() > exportLimit ? 'MP4 export supports up to 60 seconds of shared playback.'
    : previewing ? 'Previewing the saved edit. Angle 1 supplies the audio.'
    : cuts.length ? 'Preview your edit or export it with audio from Angle 1.'
    : 'Record your angle switches to make a replay you can share.';
}

function renderCuts() {
  const visible = cuts.filter(cut => cut.time < replayDuration());
  cutCount.textContent = `${visible.length} ${visible.length === 1 ? 'switch' : 'switches'}`;
  cutList.hidden = !visible.length;
  cutList.replaceChildren(...visible.map(({ time, angle }) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${formatTime(time)} · Angle ${angle + 1}`;
    button.addEventListener('click', () => {
      previewing = true;
      seek(range.start + time);
      showAngle(angle);
      refreshEdit();
    });
    item.append(button);
    return item;
  }));
}

async function startExport() {
  if (exportJob) {
    exportJob.abort();
    return;
  }
  stop();
  clearDownload();
  const job = new AbortController();
  exportJob = job;
  const { signal } = job;
  refreshEdit();
  announceExport('Preparing MP4…');
  try {
    const { exportReplay } = await import('./export.js');
    const result = await exportReplay({ sources: [...sources], offset, range, cuts, signal,
      onProgress: progress => announceExport(`Rendering MP4… ${Math.round(progress * 100)}%`),
    });
    signal.throwIfAborted();
    download.href = URL.createObjectURL(result);
    download.hidden = false;
    announceExport('MP4 ready to download.');
  } catch (error) {
    announceExport(signal.aborted ? 'Export canceled.' : `Could not export: ${error.message}`);
  } finally {
    exportJob = null;
    refreshEdit();
  }
}

function stop() {
  playback++;
  cancelAnimationFrame(frame);
  a.pause();
  b.pause();
  b.playbackRate = 1;
  play.textContent = 'Play';
}

function seek(referenceTime) {
  if (!hasOverlap()) return;
  a.currentTime = referenceTime;
  b.currentTime = Math.max(0, referenceTime - offset);
  refreshTime();
}

function refresh() {
  const ready = clipsReady();
  const available = hasOverlap();
  offsetInput.disabled = !ready || !!operation;
  sync.disabled = !ready || !!operation;
  play.disabled = sound.disabled = timeline.disabled = !available;
  timeline.max = available ? range.end - range.start : 1;
  screen.dataset.ready = available;
  empty.hidden = available;
  viewLabel.hidden = !available;
  empty.textContent = ready ? 'Adjust the offset so the clips overlap.' : 'Load the demo or choose two clips of the same moment.';
  angles.forEach(angle => { angle.querySelector('.cut').disabled = !available; });
  renderCuts();
  refreshEdit();
  refreshTime();
}

function applyOffset(nextOffset) {
  stop();
  recording = false;
  if (offset !== nextOffset) {
    exportJob?.abort();
    clearDownload();
  }
  offset = nextOffset;
  offsetInput.value = offset.toFixed(2);
  range = sharedRange(a.duration, b.duration, offset);
  refresh();
  seek(range.start);
}

function finishIfAtEnd() {
  if (hasOverlap() && (a.currentTime >= range.end - 0.015 || a.ended)) {
    stop();
    recording = false;
    refreshEdit();
    seek(range.end);
    return true;
  }
  return false;
}

function tick() {
  if (finishIfAtEnd()) return;

  if (!a.seeking && !b.seeking) {
    const target = a.currentTime - offset;
    const drift = target - b.currentTime;
    if (Math.abs(drift) > 0.12) b.currentTime = Math.max(0, target);
    b.playbackRate = Math.abs(drift) < 0.025 ? 1 : 1 + Math.max(-0.08, Math.min(0.08, drift));
  }
  refreshTime();
  frame = requestAnimationFrame(tick);
}

async function togglePlay() {
  if (!hasOverlap()) return;
  if (!a.paused) {
    stop();
    return;
  }
  seek(a.currentTime >= range.end - 0.05 ? range.start : a.currentTime);
  const attempt = ++playback;
  play.textContent = 'Pause';
  try {
    await Promise.all([a.play(), b.play()]);
    if (attempt === playback) tick();
  } catch {
    if (attempt !== playback) return;
    stop();
    status.textContent = 'Playback could not start. Try Play again or choose another clip.';
  }
}

function drawThumbnail(index) {
  const video = videos[index];
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
  const canvas = angles[index].querySelector('canvas');
  const context = canvas.getContext('2d');
  const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
  const width = video.videoWidth * scale;
  const height = video.videoHeight * scale;
  context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}

function cancelSync() {
  operation?.abort();
  operation = null;
}

function setSource(index, { name, url, file }) {
  stop();
  cancelSync();
  exportJob?.abort();
  clearDownload();
  cuts = [];
  history = [];
  recording = previewing = false;
  const video = videos[index];
  const previous = sources[index];
  previous?.controller.abort();
  if (previous?.file) URL.revokeObjectURL(previous.url);

  const source = { name, url, file, controller: new AbortController(), ready: false };
  sources[index] = source;
  const { signal } = source.controller;
  const angle = angles[index];
  const canvas = angle.querySelector('canvas');
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  angle.querySelector('.clip-name').textContent = name;
  status.textContent = `Loading angle ${index + 1}…`;
  refresh();

  function rejectSource(message) {
    source.ready = false;
    source.error = message;
    stop();
    cancelSync();
    exportJob?.abort();
    clearDownload();
    refresh();
    status.textContent = message;
  }

  video.addEventListener('loadedmetadata', () => {
    if (!Number.isFinite(video.duration) || !video.videoWidth) {
      rejectSource(`Angle ${index + 1} needs a playable video file with a known duration.`);
      return;
    }
    source.ready = true;
    if (clipsReady()) {
      applyOffset(0);
      showAngle(0);
      align();
    } else {
      refresh();
      const other = sources[1 - index];
      if (!other || other.error) {
        status.textContent = other?.error ?? 'Choose the other angle to sync this clip.';
      }
    }
  }, { signal, once: true });
  video.addEventListener('loadeddata', () => drawThumbnail(index), { signal, once: true });
  video.addEventListener('seeked', () => drawThumbnail(index), { signal });
  video.addEventListener('error', () => rejectSource(file
    ? `Angle ${index + 1} could not play. Try an H.264 MP4.`
    : 'Demo clips are missing. Run npm run demo in the project, or choose your own clips.'), { signal });
  video.src = url;
  video.load();
}

async function decode(source, signal) {
  let bytes;
  if (source.file) {
    bytes = await source.file.arrayBuffer();
  } else {
    const result = await fetch(source.url, { signal });
    if (!result.ok) throw new Error('Clip download failed.');
    bytes = await result.arrayBuffer();
  }
  signal.throwIfAborted();

  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await decoder.decodeAudioData(bytes);
  // Mix down explicitly: decodeAudioData resamples but preserves channel count.
  const mono = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += samples[i] / audio.numberOfChannels;
  }
  return mono;
}

function matchInWorker(samples, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./sync-worker.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = event => resolve(event.data);
    worker.onerror = reject;
    worker.postMessage(samples, samples.map(sample => sample.buffer));
  }).finally(() => worker.terminate());
}

async function align() {
  if (!clipsReady() || operation) return;
  if (videos.some(video => video.duration > maxAutoDuration + 0.05)) {
    status.textContent = 'Auto-sync supports clips up to 60 seconds. Trim them or enter an offset.';
    return;
  }
  if (sources.some(source => source.file?.size > 150 * 1024 ** 2)) {
    status.textContent = 'Auto-sync supports files up to 150 MB. Try a smaller export or enter an offset.';
    return;
  }

  stop();
  recording = false;
  const current = new AbortController();
  operation = current;
  const { signal } = current;
  status.textContent = 'Listening for matching audio…';
  refresh();

  try {
    const samples = await Promise.all(sources.map(source => decode(source, signal)));
    const result = await matchInWorker(samples, signal);
    if (signal.aborted) return;
    if (result.matched) {
      applyOffset(result.offset);
      status.textContent = `Audio matched. Both angles share ${(range.end - range.start).toFixed(1)} seconds.`;
    } else {
      status.textContent = 'No clear audio match. Try clips with a shared sound or enter an offset.';
    }
  } catch {
    if (!signal.aborted) status.textContent = 'Could not read both audio tracks. Try an MP4 with audio or enter an offset.';
  } finally {
    if (operation === current) {
      operation = null;
      refresh();
    }
  }
}

angles.forEach((angle, index) => {
  angle.querySelector('.cut').addEventListener('click', () => chooseAngle(index));
  angle.querySelector('input').addEventListener('change', event => {
    const file = event.currentTarget.files[0];
    event.currentTarget.value = '';
    if (file) setSource(index, { file, name: file.name, url: URL.createObjectURL(file) });
    credit.hidden = !sources.some(source => source && !source.file);
  });
});

demo.addEventListener('click', () => {
  setSource(0, { name: 'Stage view', url: `${import.meta.env.BASE_URL}demo/camera-a.mp4` });
  setSource(1, { name: 'Crowd view', url: `${import.meta.env.BASE_URL}demo/camera-b.mp4` });
  credit.hidden = false;
});
sync.addEventListener('click', align);
play.addEventListener('click', togglePlay);
record.addEventListener('click', () => {
  recording = !recording;
  previewing = true;
  refreshTime();
  refreshEdit();
});
preview.addEventListener('click', () => {
  previewing = !previewing;
  refreshTime();
  refreshEdit();
});
undo.addEventListener('click', () => {
  cuts = history.pop();
  clearDownload();
  previewing = true;
  refreshTime();
  renderCuts();
  refreshEdit();
});
exportButton.addEventListener('click', startExport);
a.addEventListener('ended', finishIfAtEnd);
a.addEventListener('timeupdate', () => {
  if (!a.paused && !a.seeking) finishIfAtEnd();
});
b.addEventListener('ended', () => {
  // The follower can run ahead when the reference buffers or a tab is throttled.
  if (a.paused || finishIfAtEnd()) return;
  const attempt = playback;
  b.currentTime = Math.max(0, a.currentTime - offset);
  b.play().catch(() => {
    if (attempt !== playback) return;
    stop();
    status.textContent = 'Angle 2 stopped early. Press Play to resume both angles.';
  });
});
timeline.addEventListener('input', () => seek(range.start + Number(timeline.value)));
sound.addEventListener('click', () => {
  a.muted = !a.muted;
  sound.textContent = a.muted ? 'Unmute' : 'Mute';
  sound.setAttribute('aria-pressed', a.muted);
});
offsetInput.addEventListener('change', () => {
  const next = offsetInput.valueAsNumber;
  if (!Number.isFinite(next)) {
    offsetInput.value = offset.toFixed(2);
    return;
  }
  applyOffset(next);
  status.textContent = hasOverlap() ? 'Manual offset applied.' : 'This offset leaves no shared playback time.';
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.metaKey || event.altKey || event.ctrlKey ||
      event.target.closest('input, textarea, select, [contenteditable]')) return;
  if (event.code === 'Space' && hasOverlap() && !event.target.closest('button, a')) {
    event.preventDefault();
    togglePlay();
  }
  if (event.key === '1') chooseAngle(0);
  if (event.key === '2') chooseAngle(1);
});
