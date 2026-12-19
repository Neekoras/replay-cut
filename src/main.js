import './style.css';
import { SAMPLE_RATE, sharedRange } from './sync.js';
import { angleAt, insertCut, removeRedundantCuts, REPLAY_FRAME_RATE } from './cuts.js';
import { replaySections } from './timing.js';
import { bindTimelineDrag } from './timeline-drag.js';
import { bindVisualSync } from './visual-sync.js';

const get = selector => document.querySelector(selector);
let a = get('#video-a');
let b = get('#video-b');
const screen = get('.screen');
const empty = get('#empty');
const viewLabel = get('#view-label');
const angles = [...document.querySelectorAll('.angle')];
const cameraMode = get('#camera-mode');
const play = get('#play');
const sound = get('#sound');
const timeline = get('#timeline');
const time = get('#time');
const offsetInput = get('#offset');
const earlier = get('#earlier');
const later = get('#later');
const status = get('#status');
const sync = get('#sync');
const alignVisually = get('#align-visually');
const demo = get('#demo');
const credit = get('#credit');
const record = get('#record');
const preview = get('#preview');
const undo = get('#undo');
const exportButton = get('#export');
const download = get('#download');
const cutList = get('#cut-list');
const cutCount = get('#cut-count');
const cutEditor = get('#cut-editor');
const cutTime = get('#cut-time');
const cutAngle = get('#cut-angle');
const cutBack = get('#cut-back');
const cutForward = get('#cut-forward');
const deleteCut = get('#delete-cut');
const editHint = get('#edit-hint');
const exportStatus = get('#export-status');
const precision = get('#precision');
const timelineEdits = get('#timeline-edits');
const rangeTrack = get('#range-track');
const rangeStrip = get('#range-strip');
const inHandle = get('#in-handle');
const outHandle = get('#out-handle');
const cutTrack = get('#cut-track');
const stepBack = get('#step-back');
const stepForward = get('#step-forward');
const rangePanel = get('#range-panel');
const rangeForm = get('#range-form');
const rangeIn = get('#range-in');
const rangeOut = get('#range-out');
const rangeDuration = get('#range-duration');
const rangeMessage = get('#range-message');
const markIn = get('#mark-in');
const markOut = get('#mark-out');
const playRange = get('#play-range');
const loopRange = get('#loop-range');
const resetRange = get('#reset-range');
const slowPanel = get('#slow-panel');
const slowForm = get('#slow-form');
const slowStart = get('#slow-start');
const slowEnd = get('#slow-end');
const slowRate = get('#slow-rate');
const slowSummary = get('#slow-summary');
const slowMessage = get('#slow-message');
const slowTrack = get('#slow-track');
const slowStrip = get('#slow-strip');
const useRange = get('#use-range');
const removeSlow = get('#remove-slow');
const sources = [null, null];
const videos = [a, b];
const videoTemplates = videos.map(video => video.cloneNode(false));
const pendingSources = new Set();
const sourceErrors = ['', ''];
const sourceLoadTimeout = 20_000;
const maxAutoDuration = 60;
const minimumOverlap = 0.05;
const timingEpsilon = 1e-9;
const hasUsableOverlap = ({ start, end }) => end - start >= minimumOverlap - timingEpsilon;
const editTimingConflict = 'This alignment would put a saved cut, range, or undo step outside shared playback. Choose samples that keep those moments in both clips.';

let offset = 0;
let range = { start: 0, end: 0 };
let operation = null;
let frame = 0;
let playback = 0;
let cuts = [];
let selectedCut = null;
let history = [];
let recording = false;
let previewing = false;
let exportJob = null;
let trim = { start: 0, end: null };
let rangePlayback = null;
let slow = null;
let dragReadout = '';
let syncMessage = status.textContent;

const clipsReady = () => sources.every(source => source?.ready);
const hasOverlap = () => clipsReady() && hasUsableOverlap(range);
const replayDuration = () => hasOverlap() ? range.end - range.start : 0;
const replayPosition = () => Math.max(0, Math.min(replayDuration(), a.currentTime - range.start));
const exportLimit = 60;
const frameDuration = 1 / REPLAY_FRAME_RATE;
const trimEnd = () => trim.end ?? replayDuration();
const trimmedDuration = () => trimEnd() - trim.start;
const outputDuration = () => replaySections(trim.start, trimEnd(), slow).at(-1)?.outputEnd ?? 0;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const milliseconds = seconds => Math.round(seconds * 1000) / 1000;

function formatTime(seconds, precision = 1) {
  const unitsPerSecond = 10 ** precision;
  const units = Math.round(Math.max(0, seconds) * unitsPerSecond);
  const wholeSeconds = Math.floor(units / unitsPerSecond);
  const fraction = String(units % unitsPerSecond).padStart(precision, '0');
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}.${fraction}`;
}

function refreshTime(position = replayPosition()) {
  const duration = replayDuration();
  timeline.value = position;
  time.textContent = dragReadout || `${formatTime(position, 3)} / ${formatTime(duration)}`;
  if (previewing) showAngle(angleAt(cuts, position + timingEpsilon));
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
    if (!exportJob && !operation && position < replayDuration() - 1 / REPLAY_FRAME_RATE) {
      const updated = insertCut(cuts, position, index);
      if (updated !== cuts) saveCuts(updated);
    }
  } else {
    if (rangePlayback) stop();
    previewing = false;
  }
  showAngle(index);
  refreshEdit();
}

function announceExport(message) {
  exportStatus.hidden = !message;
  exportStatus.textContent = message;
}

function refreshStatus() {
  const loading = [...pendingSources].map(request => request.label);
  const errors = sourceErrors.filter(Boolean);
  const message = [...loading, ...errors, loading.length ? '' : syncMessage].filter(Boolean).join(' ');
  if (status.textContent !== message) status.textContent = message;
}

function announceSync(message) {
  syncMessage = message;
  refreshStatus();
}

function clearDownload() {
  if (download.hasAttribute('href')) URL.revokeObjectURL(download.href);
  download.removeAttribute('href');
  download.hidden = true;
  if (!exportJob) announceExport('');
}

function announceRange(message) {
  rangeMessage.hidden = !message;
  rangeMessage.textContent = message;
}

function timelinePercent(seconds) {
  return `${replayDuration() ? seconds / replayDuration() * 100 : 0}%`;
}

function placeStrip(strip, start, end) {
  strip.style.setProperty('--start', timelinePercent(start));
  strip.style.setProperty('--width', timelinePercent(end - start));
}

function placeHandle(handle, position, label) {
  handle.style.setProperty('--position', timelinePercent(position));
  handle.title = `${label}: ${formatTime(position, 3)}`;
}

function showDragTime(label, dragging) {
  dragReadout = dragging ? label : '';
  refreshTime();
}

function drawRange(start, end) {
  placeStrip(rangeStrip, start, end);
  placeHandle(inHandle, start, 'In');
  placeHandle(outHandle, end, 'Out');
  rangeTrack.classList.toggle('close-handles', (end - start) / replayDuration() * rangeTrack.clientWidth < 53);
}

function refreshRange() {
  rangeIn.value = trim.start.toFixed(3);
  rangeOut.value = trimEnd().toFixed(3);
  const sourceLength = trimmedDuration();
  const outputLength = outputDuration();
  rangeDuration.textContent = `${formatTime(sourceLength, 3)} selected${outputLength > sourceLength + 1e-9
    ? ` · ${formatTime(outputLength, 3)} output` : ''}`;
  drawRange(trim.start, trimEnd());
}

function setTrim(start, end) {
  if (!hasOverlap() || markIn.disabled) return;
  const duration = replayDuration();
  // The displayed end is rounded to milliseconds; preserve the true endpoint.
  if (end !== trim.end && Math.abs(end - duration) <= 0.0005 + Number.EPSILON) end = null;
  const last = end ?? duration;
  if (!Number.isFinite(start) || !Number.isFinite(last) || start < 0 || last > duration ||
      last - start < frameDuration - 1e-9) {
    announceRange('Choose In and Out points within the timeline, at least one replay frame apart.');
    return;
  }
  if (rangePlayback) stop();
  if (start !== trim.start || end !== trim.end) {
    rememberEdit();
    trim = { start, end };
    clearDownload();
  }
  announceRange('');
  refreshRange();
  refreshEdit();
}

function refreshSlow() {
  slowStart.value = (slow?.start ?? trim.start).toFixed(3);
  slowEnd.value = (slow?.end ?? Math.min(trim.start + 1, trimEnd())).toFixed(3);
  slowRate.value = slow?.rate ?? 0.5;
  slowSummary.textContent = slow ? `${slow.rate}× · ${formatTime(slow.start, 3)}–${formatTime(slow.end, 3)}` : '';
  slowTrack.hidden = !slow || !hasOverlap();
  if (slow) placeStrip(slowStrip, slow.start, slow.end);
}

function announceSlow(message) {
  slowMessage.hidden = !message;
  slowMessage.textContent = message;
}

function setSlow(next) {
  if (useRange.disabled) return;
  if (next && (!Number.isFinite(next.start) || !Number.isFinite(next.end) || next.start < 0 ||
      next.end > replayDuration() || next.end - next.start < frameDuration - 1e-9)) {
    announceSlow('Choose start and end points within the timeline, at least one replay frame apart.');
    return;
  }
  if (next?.start !== slow?.start || next?.end !== slow?.end || next?.rate !== slow?.rate) {
    stop();
    rememberEdit();
    slow = next;
    clearDownload();
  }
  announceSlow('');
  refreshSlow();
  refreshRange();
  refreshEdit();
}

function refreshEdit() {
  const ready = hasOverlap() && !operation && !exportJob;
  alignVisually.disabled = !clipsReady() || !!exportJob;
  earlier.disabled = later.disabled = !clipsReady() || !!operation || !!exportJob;
  record.disabled = !ready;
  preview.disabled = !ready || !cuts.length || recording;
  undo.disabled = !ready || !history.length;
  const tooLong = outputDuration() > exportLimit + 1e-9;
  exportButton.disabled = !exportJob && (!ready || tooLong || recording);
  exportButton.textContent = exportJob ? 'Cancel export' : 'Export MP4';
  record.textContent = recording ? 'Stop recording' : 'Record cuts';
  record.setAttribute('aria-pressed', recording);
  preview.setAttribute('aria-pressed', previewing && !recording);
  const mode = recording ? 'Recording: Choose an angle to save a switch.' : 'Camera buttons preview only.';
  cameraMode.hidden = !hasOverlap();
  cameraMode.dataset.recording = recording;
  if (cameraMode.textContent !== mode) cameraMode.textContent = mode;
  cutEditor.hidden = !ready || recording || !selectedCut || selectedCut.time >= replayDuration();
  precision.hidden = timelineEdits.hidden = rangePanel.hidden = slowPanel.hidden = !hasOverlap();
  stepBack.disabled = stepForward.disabled = !ready;
  for (const control of [...rangeForm.elements, ...slowForm.elements, markIn, markOut, playRange, loopRange,
    resetRange, inHandle, outHandle, useRange, removeSlow, ...cutTrack.children]) {
    control.disabled = !ready || recording;
  }
  loopRange.setAttribute('aria-pressed', rangePlayback?.loop === true);
  resetRange.disabled ||= trim.start === 0 && trim.end === null;
  removeSlow.disabled ||= !slow;
  editHint.textContent = recording ? 'Choose an angle or press 1 or 2 to save a switch here.'
    : tooLong ? 'Set an export range and speed that render to 60 seconds or less.'
    : previewing && cuts.length ? 'Previewing the saved edit. Select a switch to change it.'
    : cuts.length ? 'Preview your edit or export it with audio from Angle 1.'
    : 'Record your angle switches to make a replay you can share.';
}

function rememberEdit() {
  history.push({ cuts, trim, slow });
}

function saveCuts(updated, selection = null) {
  rememberEdit();
  cuts = updated;
  selectedCut = updated.includes(selection) ? selection : null;
  clearDownload();
  renderCuts();
}

function renderCuts() {
  dragReadout = '';
  const visible = cuts.filter(cut => cut.time < replayDuration());
  cutCount.textContent = `${visible.length} ${visible.length === 1 ? 'switch' : 'switches'}`;
  cutList.hidden = !visible.length;
  cutList.replaceChildren(...visible.map(cut => {
    const { time, angle } = cut;
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const precision = Math.round(time * 1000) % 100 === 0 ? 1 : 3;
    button.textContent = `${formatTime(time, precision)} · Angle ${angle + 1}`;
    button.addEventListener('click', () => selectCut(cut));
    item.append(button);
    return item;
  }));
  cutTrack.hidden = !visible.length;
  cutTrack.replaceChildren(...visible.map(createCutMarker));
  markSelectedCut();
  refreshCutFields();
}

function markSelectedCut() {
  const selected = cuts.indexOf(selectedCut);
  for (const [index, button] of [...cutList.querySelectorAll('button')].entries()) {
    button.setAttribute('aria-pressed', index === selected);
    cutTrack.children[index].setAttribute('aria-pressed', index === selected);
  }
}

function selectCut(cut) {
  if (!recording) stop();
  selectedCut = cut;
  markSelectedCut();
  refreshCutFields();
  previewing = true;
  seek(range.start + cut.time);
  showAngle(cut.angle);
  refreshEdit();
}

function cutLimits(cut) {
  const index = cuts.indexOf(cut);
  const previous = cuts[index - 1];
  const next = cuts[index + 1];
  const firstMillisecond = previous ? Math.floor((previous.time + timingEpsilon) * 1000) + 1 : 0;
  const lastMillisecond = Math.ceil((Math.min(replayDuration(), next?.time ?? Infinity) - timingEpsilon) * 1000) - 1;
  return [firstMillisecond / 1000, lastMillisecond / 1000];
}

function constrainCutMove(cut, position, target = position) {
  const [first, last] = cutLimits(cut);
  if (first > last) return cut.time;
  const bounded = clamp(target, first, last);
  return (bounded - cut.time) * (position - cut.time) > 0 ? bounded : cut.time;
}

function createCutMarker(cut) {
  const marker = document.createElement('button');
  marker.type = 'button';
  marker.className = 'timeline-handle';
  marker.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
  const label = document.createElement('span');
  label.textContent = cut.angle + 1;
  marker.append(label);
  const place = position => {
    placeHandle(marker, position, `Angle ${cut.angle + 1} cut`);
    marker.setAttribute('aria-label', marker.title);
  };
  const update = (position, dragging) => {
    place(position);
    showDragTime(marker.title, dragging);
  };
  const constrain = position => constrainCutMove(cut, position, milliseconds(position));
  const commit = position => {
    if (marker.disabled || position === cut.time) return;
    selectCut(cut);
    updateSelectedCut({ ...cut, time: position });
    cutTrack.children[cuts.indexOf(selectedCut)]?.focus({ preventScroll: true });
  };
  place(cut.time);
  bindTimelineDrag(marker, cutTrack, { getTime: () => cut.time, getDuration: replayDuration, constrain, update, commit });
  bindHandleKeys(marker, direction => commit(constrainCutMove(cut, cut.time + direction * frameDuration)));
  marker.addEventListener('click', () => selectCut(cut));
  return marker;
}

function bindHandleKeys(handle, nudge) {
  handle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    nudge(event.key === 'ArrowLeft' ? -1 : 1);
  });
}

function bindTrimHandle(handle, isIn) {
  const getTime = () => isIn ? trim.start : trimEnd();
  const constrain = position => isIn
    ? clamp(position, 0, trimEnd() - frameDuration)
    : clamp(position, trim.start + frameDuration, replayDuration());
  const update = (position, dragging = false) => {
    drawRange(isIn ? position : trim.start, isIn ? trimEnd() : position);
    showDragTime(handle.title, dragging);
  };
  const commit = position => {
    if (handle.disabled || position === getTime()) {
      update(getTime());
      return;
    }
    if (isIn) setTrim(position, trim.end);
    else setTrim(trim.start, position);
  };
  bindTimelineDrag(handle, rangeTrack, { getTime, getDuration: replayDuration,
    constrain: position => constrain(milliseconds(position)), update, commit,
  });
  bindHandleKeys(handle, direction => commit(constrain(getTime() + direction * frameDuration)));
}

function refreshCutFields() {
  if (!selectedCut) return;
  const [min, max] = cutLimits(selectedCut);
  const display = selectedCut.time.toFixed(3);
  // Alignment can leave a cut between milliseconds. Allow its displayed value
  // so saving a camera-only change does not move the cut or fail validation.
  cutTime.min = Math.min(min, Number(display));
  cutTime.max = Math.max(max, Number(display));
  cutTime.value = display;
  cutAngle.value = selectedCut.angle;
  cutBack.disabled = selectedCut.time <= min;
  cutForward.disabled = selectedCut.time >= max;
}

function nudgeCut(direction) {
  if (cutEditor.hidden) return;
  const bounded = constrainCutMove(selectedCut, selectedCut.time + direction * frameDuration);
  if (bounded !== selectedCut.time) updateSelectedCut({ ...selectedCut, time: bounded });
}

function stepFrame(direction) {
  if (!hasOverlap() || stepBack.disabled) return;
  stop();
  seek(range.start + Math.max(0, Math.min(replayDuration(), replayPosition() + direction * frameDuration)));
}

function markRangePoint(point) {
  const position = replayPosition();
  if (point === 'in') setTrim(position, trim.end);
  else setTrim(trim.start, position);
}

function updateSelectedCut(replacement) {
  if (cutEditor.hidden) return;
  const updated = cuts.slice();
  updated.splice(updated.indexOf(selectedCut), 1, ...(replacement ? [replacement] : []));
  const position = replacement?.time ?? selectedCut.time;
  saveCuts(removeRedundantCuts(updated), replacement);
  previewing = true;
  seek(range.start + position);
  refreshEdit();
  if (!selectedCut) (cutList.querySelector('button') ?? undo).focus();
}

async function startExport() {
  if (exportJob) {
    exportJob.abort();
    return;
  }
  if (exportButton.disabled) return;
  stop();
  clearDownload();
  const settings = {
    sources: [...sources], offset, cuts, overlapStart: range.start,
    sections: replaySections(trim.start, trimEnd(), slow),
  };
  const job = new AbortController();
  exportJob = job;
  const { signal } = job;
  refreshEdit();
  announceExport('Preparing MP4…');
  try {
    const { exportReplay } = await import('./export.js');
    const result = await exportReplay({ ...settings, signal,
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
  setPlaybackRates(1);
  play.textContent = 'Play';
  rangePlayback = null;
  loopRange.setAttribute('aria-pressed', 'false');
}

function seek(referenceTime) {
  if (!hasOverlap()) return;
  if (rangePlayback) stop();
  positionVideos(referenceTime);
}

function speedAt(referenceTime) {
  const position = referenceTime - range.start;
  return slow && position >= slow.start - 1e-9 && position < slow.end - 1e-9 ? slow.rate : 1;
}

function setPlaybackRates(aRate, bRate = aRate) {
  if (a.playbackRate !== aRate) a.playbackRate = aRate;
  if (b.playbackRate !== bRate) b.playbackRate = bRate;
}

function positionVideos(referenceTime) {
  a.currentTime = referenceTime;
  b.currentTime = Math.max(0, referenceTime - offset);
  if (!a.paused) setPlaybackRates(speedAt(referenceTime));
  refreshTime(clamp(referenceTime - range.start, 0, replayDuration()));
}

function refresh() {
  const ready = clipsReady();
  const available = hasOverlap();
  refreshSyncControls();
  play.disabled = sound.disabled = timeline.disabled = !available;
  timeline.max = available ? range.end - range.start : 1;
  screen.dataset.ready = available;
  empty.hidden = available;
  viewLabel.hidden = !available;
  empty.textContent = ready ? 'No shared playback. Align visually or adjust the offset.' : 'Load the demo or choose two clips of the same moment.';
  angles.forEach(angle => { angle.querySelector('.cut').disabled = !available; });
  renderCuts();
  refreshRange();
  refreshSlow();
  refreshEdit();
  refreshTime();
}

function refreshSyncControls() {
  offsetInput.disabled = sync.disabled = !clipsReady() || !!operation;
}

const hasTrim = trim => trim.start !== 0 || trim.end !== null;

function wouldClipSavedEdit(nextRange) {
  const usable = hasUsableOverlap(nextRange);
  const inside = time => usable && range.start + time >= nextRange.start - timingEpsilon &&
    range.start + time <= nextRange.end + timingEpsilon;
  const insideSpan = (start, end) => inside(start) && inside(end);
  return [{ cuts, trim, slow }, ...history].some(edit =>
    edit.cuts.some(cut => !inside(cut.time) || range.start + cut.time >= nextRange.end - timingEpsilon) ||
    (hasTrim(edit.trim) && !insideSpan(edit.trim.start, edit.trim.end ?? replayDuration())) ||
    (edit.slow && !insideSpan(edit.slow.start, edit.slow.end))
  );
}

function applyOffset(nextOffset, referenceTime = null) {
  const nextRange = sharedRange(a.duration, b.duration, nextOffset);
  const rangeChanged = nextRange.start !== range.start || nextRange.end !== range.end;
  if (rangeChanged && wouldClipSavedEdit(nextRange)) {
    offsetInput.value = offset.toFixed(3);
    announceSync(editTimingConflict);
    return false;
  }
  stop();
  recording = false;
  if (offset !== nextOffset) {
    exportJob?.abort();
    clearDownload();
  }
  if (rangeChanged) {
    // Keep every edit on its original Angle 1 source moment, including edits
    // that can be restored with Undo. The untrimmed default follows the overlap.
    const move = time => clamp(time + (range.start - nextRange.start), 0, nextRange.end - nextRange.start);
    const rebase = edit => ({
      cuts: edit.cuts.map(cut => ({ ...cut, time: move(cut.time) })),
      trim: hasTrim(edit.trim) ? { start: move(edit.trim.start), end: move(edit.trim.end ?? replayDuration()) } : edit.trim,
      slow: edit.slow && { ...edit.slow, start: move(edit.slow.start), end: move(edit.slow.end) },
    });
    const selectedIndex = cuts.indexOf(selectedCut);
    ({ cuts, trim, slow } = rebase({ cuts, trim, slow }));
    selectedCut = cuts[selectedIndex] ?? null;
    history = history.map(rebase);
  }
  offset = nextOffset;
  offsetInput.value = offset.toFixed(3);
  range = nextRange;
  refresh();
  seek(Math.max(range.start, Math.min(range.end, referenceTime ?? range.start)));
  return true;
}

function nudgeOffset(direction) {
  if (!applyOffset(offset + direction / REPLAY_FRAME_RATE, a.currentTime)) return;
  announceSync(hasOverlap()
    ? `Angle 2 moved one replay frame ${direction < 0 ? 'earlier' : 'later'}.`
    : 'This offset leaves no shared playback time.');
}

function finishIfAtEnd() {
  if (visualSync.active) return false;
  const end = rangePlayback?.end ?? range.end;
  if (hasOverlap() && !a.seeking && (a.currentTime >= end - (rangePlayback ? 0.001 : 0.015) || a.ended)) {
    if (rangePlayback?.loop) {
      startPlayback(rangePlayback.start, rangePlayback);
      return true;
    }
    stop();
    recording = false;
    refreshEdit();
    seek(end);
    return true;
  }
  return false;
}

function updatePlayback() {
  if (finishIfAtEnd()) return false;
  const rate = speedAt(a.currentTime);
  if (!a.seeking && !b.seeking) {
    const target = a.currentTime - offset;
    const drift = target - b.currentTime;
    if (Math.abs(drift) > 0.12) b.currentTime = Math.max(0, target);
    // Avoid dipping below the lowest supported preview speed for drift correction.
    const correction = Math.abs(drift) < 0.025 ? 0 : clamp(drift, -0.08, 0.08);
    setPlaybackRates(rate, Math.max(0.25, rate * (1 + correction)));
  } else {
    setPlaybackRates(rate);
  }
  refreshTime();
  return true;
}

function tick() {
  if (updatePlayback()) frame = requestAnimationFrame(tick);
}

function togglePlay() {
  if (!hasOverlap()) return;
  if (!a.paused) {
    stop();
    return;
  }
  startPlayback(a.currentTime >= range.end - 0.05 ? range.start : a.currentTime);
}

async function startPlayback(start, selection = null) {
  cancelAnimationFrame(frame);
  positionVideos(start);
  setPlaybackRates(speedAt(start));
  rangePlayback = selection;
  loopRange.setAttribute('aria-pressed', selection?.loop === true);
  const attempt = ++playback;
  play.textContent = 'Pause';
  try {
    await Promise.all([a.play(), b.play()]);
    if (attempt === playback) tick();
  } catch {
    if (attempt !== playback) return;
    stop();
    announceSync('Playback could not start. Try Play again or choose another clip.');
  }
}

function drawThumbnail(index) {
  const video = videos[index];
  if (visualSync.active || video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      !video.videoWidth || !video.videoHeight) return;
  const canvas = angles[index].querySelector('canvas');
  const context = canvas.getContext('2d');
  const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
  const width = video.videoWidth * scale;
  const height = video.videoHeight * scale;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}

function cancelSync() {
  operation?.abort();
  operation = null;
}

function unloadClip(video, source) {
  video.removeAttribute('src');
  video.load();
  if (source?.file) URL.revokeObjectURL(source.url);
}

function finishSourceRequest(request, keepClips = false) {
  pendingSources.delete(request);
  request.controller.abort();
  for (const clip of request.clips) {
    clearTimeout(clip.timeout);
    if (!keepClips) unloadClip(clip.video, clip);
  }
}

function sourceError(clip, reason) {
  if (!clip.file) {
    return reason === 'timeout' ? 'Demo clips took too long to load. Try Load demo again or choose your own clips.'
      : 'Demo clips are missing. Run npm run demo in the project, or choose your own clips.';
  }
  const number = clip.index + 1;
  const retained = sources[clip.index]?.ready ? ' Your current clip was kept.' : '';
  if (reason === 'clock') {
    return `Angle ${number} could not prepare the clip's timeline. Try re-exporting it as an H.264 MP4 with video and audio starting at zero.${retained}`;
  }
  const problem = reason === 'metadata' ? `Angle ${number} needs a playable video file with a known duration.`
    : reason === 'timeout' ? `Angle ${number} took too long to load.`
    : `Angle ${number} could not play.`;
  return `${problem} Try an H.264 MP4.${retained}`;
}

function stageSources(choices) {
  const indices = choices.map(clip => clip.index);
  // The latest choice wins for each angle. The demo is a single request for both angles.
  for (const request of pendingSources) {
    if (request.clips.some(clip => indices.includes(clip.index))) finishSourceRequest(request);
  }
  for (const index of indices) sourceErrors[index] = '';
  const clips = choices.map(clip => ({
    ...clip, url: clip.file ? URL.createObjectURL(clip.file) : clip.url,
    video: videoTemplates[clip.index].cloneNode(false), ready: false,
  }));
  const request = {
    clips,
    label: clips.length === 2 ? 'Checking demo clips…' : `Checking Angle ${indices[0] + 1}…`,
    controller: new AbortController(),
  };
  pendingSources.add(request);
  refreshStatus();

  const { signal } = request.controller;
  for (const clip of clips) {
    const { video } = clip;
    const reject = reason => {
      if (signal.aborted) return;
      finishSourceRequest(request);
      sourceErrors[clip.index] = sourceError(clip, reason);
      refreshStatus();
    };
    const checkMetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0 && video.videoWidth && video.videoHeight) return true;
      reject('metadata');
      return false;
    };
    const checkFrame = () => {
      if (video.error || video.seeking ||
          video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !checkMetadata()) return;
      while (clip.clockProbes?.length) {
        const target = clip.clockProbes[0];
        if (clip.clockTarget !== target) {
          clip.clockTarget = target;
          video.currentTime = target;
        }
        if (video.seeking) return;
        if (Math.abs(video.currentTime - target) > 0.002) {
          reject('clock');
          return;
        }
        clip.clockProbes.shift();
      }
      clip.ready = true;
      clearTimeout(clip.timeout);
      if (clips.every(clip => clip.ready && !clip.video.error)) {
        finishSourceRequest(request, true);
        commitSources(clips);
      }
    };
    clip.timeout = setTimeout(() => reject('timeout'), sourceLoadTimeout);
    video.addEventListener('loadedmetadata', checkMetadata, { signal });
    video.addEventListener('loadeddata', checkFrame, { signal });
    video.addEventListener('canplay', checkFrame, { signal });
    video.addEventListener('error', () => reject(), { signal });
    const load = async () => {
      try {
        if (clip.file) {
          const { normalizeSourceClock } = await import('./source-clock.js');
          const { file, audioStart = 0, videoStart = 0 } = await normalizeSourceClock(clip.file, signal);
          if (signal.aborted) return;
          // WebKit can pass a staged seek and then clamp the same seek after
          // the clip is committed. Keep the current edit for known unsafe gaps.
          const webkit = /AppleWebKit\//.test(navigator.userAgent) && !/\b(?:Chrome|Chromium)\//.test(navigator.userAgent);
          if (webkit && (audioStart > 0.002 || videoStart > frameDuration)) {
            reject('clock');
            return;
          }
          if (file !== clip.file) {
            const url = URL.createObjectURL(file);
            URL.revokeObjectURL(clip.url);
            Object.assign(clip, { url, file });
          }
          const trackGap = Math.max(audioStart, videoStart > frameDuration ? videoStart : 0);
          if (trackGap > 0.002) {
            clip.clockProbes = [Math.min(0.25, trackGap / 2), 0];
            video.addEventListener('seeked', checkFrame, { signal });
          }
          clip.audioStartsLate = audioStart > 0;
        }
        video.src = clip.url;
        video.load();
      } catch {
        reject('clock');
      }
    };
    void load();
  }
}

function commitSources(clips) {
  visualSync.close();
  stop();
  cancelSync();
  exportJob?.abort();
  clearDownload();
  cuts = [];
  selectedCut = null;
  history = [];
  trim = { start: 0, end: null };
  slow = null;
  announceRange('');
  announceSlow('');
  recording = previewing = false;
  for (const { index, name, url, file, video, audioStartsLate } of clips) {
    const previous = sources[index];
    const oldVideo = videos[index];
    previous?.controller.abort();
    video.muted = oldVideo.muted;
    video.preservesPitch = oldVideo.preservesPitch;
    // Keep the decoder that produced the frame; assigning its URL again would reload the clip.
    oldVideo.replaceWith(video);
    unloadClip(oldVideo, previous);
    videos[index] = video;
    [a, b] = videos;
    const source = { url, file, index, audioStartsLate, controller: new AbortController(), ready: true };
    sources[index] = source;
    const angle = angles[index];
    const canvas = angle.querySelector('canvas');
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    angle.querySelector('.clip-name').textContent = name;
    bindClip(video, source);
    drawThumbnail(index);
  }
  credit.hidden = !sources.some(source => source && !source.file);

  if (clipsReady()) {
    applyOffset(0);
    showAngle(0);
    align();
  } else {
    refresh();
    const activeError = sources.find(source => source?.error)?.error;
    announceSync(activeError ?? (sourceErrors.some(Boolean) ? '' : 'Choose the other angle to sync this clip.'));
  }
}

function bindClip(video, source) {
  const { index } = source;
  const { signal } = source.controller;

  video.addEventListener('seeked', () => drawThumbnail(index), { signal });
  if (video.requestVideoFrameCallback) {
    let previewFrame;
    const update = () => {
      drawThumbnail(index);
      previewFrame = video.requestVideoFrameCallback(update);
    };
    previewFrame = video.requestVideoFrameCallback(update);
    signal.addEventListener('abort', () => video.cancelVideoFrameCallback(previewFrame), { once: true });
  } else {
    video.addEventListener('timeupdate', () => drawThumbnail(index), { signal });
  }
  video.addEventListener('error', () => {
    if (!video.error) return;
    source.ready = false;
    source.error = sourceError(source);
    visualSync.close();
    stop();
    cancelSync();
    exportJob?.abort();
    clearDownload();
    refresh();
    announceSync(source.error);
  }, { signal });
  if (index === 0) {
    video.addEventListener('ended', finishIfAtEnd, { signal });
    video.addEventListener('timeupdate', () => {
      // Media events continue when a background tab stops getting animation frames.
      if (!visualSync.active && !video.paused && !video.seeking) updatePlayback();
    }, { signal });
  } else {
    video.addEventListener('ended', () => {
      // The follower can run ahead when the reference buffers or a tab is throttled.
      if (visualSync.active || a.paused || finishIfAtEnd()) return;
      const attempt = playback;
      video.currentTime = Math.max(0, a.currentTime - offset);
      video.play().catch(() => {
        if (attempt !== playback) return;
        stop();
        announceSync('Angle 2 stopped early. Press Play to resume both angles.');
      });
    }, { signal });
  }
}

async function decode(source, signal) {
  if (source.audioStartsLate) {
    const { decodeDelayedAudio } = await import('./source-clock.js');
    return decodeDelayedAudio(source.file, SAMPLE_RATE, maxAutoDuration + 0.05, signal);
  }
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
  signal.throwIfAborted();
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
  if (!clipsReady() || operation || visualSync.active) return;
  if (videos.some(video => video.duration > maxAutoDuration + 0.05)) {
    announceSync('Auto-sync supports clips up to 60 seconds. Align visually or enter an offset.');
    return;
  }
  if (sources.some(source => source.file?.size > 150 * 1024 ** 2)) {
    announceSync('Auto-sync supports files up to 150 MB. Align visually or enter an offset.');
    return;
  }

  stop();
  recording = false;
  const current = new AbortController();
  operation = current;
  const { signal } = current;
  announceSync('Listening for matching audio…');
  refresh();

  try {
    const samples = await Promise.all(sources.map(source => decode(source, signal)));
    const result = await matchInWorker(samples, signal);
    if (signal.aborted) return;
    if (result.matched) {
      if (applyOffset(result.offset)) {
        announceSync(`Audio matched. Both angles share ${(range.end - range.start).toFixed(1)} seconds.`);
      }
    } else {
      announceSync('No clear audio match. Align visually or enter an offset.');
    }
  } catch {
    if (!signal.aborted) announceSync('Could not read both audio tracks. Align visually or enter an offset.');
  } finally {
    if (operation === current) {
      operation = null;
      refresh();
    }
  }
}

const visualSync = bindVisualSync({
  videos, formatTime, frameDuration,
  onOpen() {
    if (!clipsReady() || exportJob) return false;
    stop();
    if (operation) {
      cancelSync();
      refreshSyncControls();
      refreshEdit();
      announceSync('Audio sync stopped. Align visually or run Auto-sync again.');
    }
    return true;
  },
  checkOffset(nextOffset) {
    const nextRange = sharedRange(a.duration, b.duration, nextOffset);
    const duration = nextRange.end - nextRange.start;
    if (!hasUsableOverlap(nextRange)) {
      return { canApply: false, message: 'These samples leave no usable shared playback. Pick another moment in both clips.' };
    }
    if (wouldClipSavedEdit(nextRange)) return { canApply: false, message: editTimingConflict };
    return { canApply: true, message: `Overlap after alignment: ${formatTime(duration, 3)}` };
  },
  onApply(nextOffset, referenceTime) {
    if (!applyOffset(nextOffset, referenceTime)) return false;
    announceSync(`Visual alignment applied. Both angles share ${replayDuration().toFixed(1)} seconds.`);
    return true;
  },
  onClose() {
    videos.forEach((_, index) => drawThumbnail(index));
  },
});

angles.forEach((angle, index) => {
  angle.querySelector('.cut').addEventListener('click', () => chooseAngle(index));
  angle.querySelector('input').addEventListener('change', event => {
    const file = event.currentTarget.files[0];
    event.currentTarget.value = '';
    if (file) stageSources([{ index, file, name: file.name }]);
  });
});

demo.addEventListener('click', () => {
  stageSources([
    { index: 0, name: 'Stage view', url: `${import.meta.env.BASE_URL}demo/camera-a.mp4` },
    { index: 1, name: 'Crowd view', url: `${import.meta.env.BASE_URL}demo/camera-b.mp4` },
  ]);
});
sync.addEventListener('click', align);
play.addEventListener('click', togglePlay);
// The exported slow section stretches the original audio, including its pitch.
a.preservesPitch = false;
record.addEventListener('click', event => {
  if (rangePlayback) stop();
  recording = !recording;
  previewing = true;
  refreshTime();
  refreshEdit();
  if (recording && cameraMode.getBoundingClientRect().top < 0) {
    cameraMode.scrollIntoView({ block: 'start', behavior: 'instant' });
    if (event.detail === 0) angles[0].querySelector('.cut').focus({ preventScroll: true });
  }
});
preview.addEventListener('click', () => {
  if (rangePlayback) stop();
  previewing = !previewing;
  refreshTime();
  refreshEdit();
});
undo.addEventListener('click', () => {
  const previous = history.pop();
  if (rangePlayback || previous.slow !== slow) stop();
  ({ cuts, trim, slow } = previous);
  selectedCut = null;
  clearDownload();
  announceRange('');
  announceSlow('');
  refreshRange();
  refreshSlow();
  previewing = true;
  refreshTime();
  renderCuts();
  refreshEdit();
});
cutEditor.addEventListener('submit', event => {
  event.preventDefault();
  if (!selectedCut) return;
  const entered = cutTime.valueAsNumber;
  const time = entered === Number(selectedCut.time.toFixed(3)) ? selectedCut.time : entered;
  const angle = Number(cutAngle.value);
  if (selectedCut.time !== time || selectedCut.angle !== angle) {
    updateSelectedCut({ time, angle });
  }
});
deleteCut.addEventListener('click', () => updateSelectedCut(null));
cutBack.addEventListener('click', () => nudgeCut(-1));
cutForward.addEventListener('click', () => nudgeCut(1));
stepBack.addEventListener('click', () => stepFrame(-1));
stepForward.addEventListener('click', () => stepFrame(1));
rangeForm.addEventListener('submit', event => {
  event.preventDefault();
  const start = rangeIn.valueAsNumber === Number(trim.start.toFixed(3)) ? trim.start : rangeIn.valueAsNumber;
  const end = rangeOut.valueAsNumber === Number(trimEnd().toFixed(3)) ? trim.end : rangeOut.valueAsNumber;
  setTrim(start, end);
});
markIn.addEventListener('click', () => markRangePoint('in'));
markOut.addEventListener('click', () => markRangePoint('out'));
playRange.addEventListener('click', event => {
  playSelection(false, event.detail === 0);
});
loopRange.addEventListener('click', event => {
  if (rangePlayback?.loop) stop();
  else playSelection(true, event.detail === 0);
});
function playSelection(loop, focusTransport) {
  previewing = true;
  const start = range.start + trim.start;
  if (screen.getBoundingClientRect().top < 0 || play.getBoundingClientRect().bottom > window.innerHeight) {
    screen.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  if (focusTransport) play.focus({ preventScroll: true });
  startPlayback(start, { start, end: range.start + trimEnd(), loop });
  refreshEdit();
}
bindTrimHandle(inHandle, true);
bindTrimHandle(outHandle, false);
window.addEventListener('resize', () => drawRange(trim.start, trimEnd()));
useRange.addEventListener('click', () => {
  slowStart.value = trim.start.toFixed(3);
  slowEnd.value = trimEnd().toFixed(3);
  announceSlow('Select a speed and apply to use these times.');
});
slowForm.addEventListener('submit', event => {
  event.preventDefault();
  const start = slowStart.valueAsNumber;
  const end = slowEnd.valueAsNumber;
  const exact = (value, saved, selected) => [saved, selected].find(time =>
    time !== undefined && Number(time.toFixed(3)) === value) ?? value;
  setSlow({
    start: exact(start, slow?.start, trim.start),
    end: exact(end, slow?.end, trimEnd()),
    rate: Number(slowRate.value),
  });
});
removeSlow.addEventListener('click', () => setSlow(null));
resetRange.addEventListener('click', () => setTrim(0, null));
exportButton.addEventListener('click', startExport);
timeline.addEventListener('input', () => seek(range.start + Number(timeline.value)));
timeline.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    stepFrame(event.key === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (event.key !== 'Home' && event.key !== 'End') return;
  event.preventDefault();
  seek(event.key === 'Home' ? range.start : range.end);
});
sound.addEventListener('click', () => {
  a.muted = !a.muted;
  sound.textContent = a.muted ? 'Unmute' : 'Mute';
  sound.setAttribute('aria-pressed', a.muted);
});
offsetInput.addEventListener('change', () => {
  const next = offsetInput.valueAsNumber;
  if (!Number.isFinite(next)) {
    offsetInput.value = offset.toFixed(3);
    return;
  }
  if (!applyOffset(next)) return;
  announceSync(hasOverlap() ? 'Manual offset applied.' : 'This offset leaves no shared playback time.');
});
earlier.addEventListener('click', () => nudgeOffset(-1));
later.addEventListener('click', () => nudgeOffset(1));
document.addEventListener('keydown', event => {
  if (visualSync.active || event.repeat || event.metaKey || event.altKey || event.ctrlKey ||
      (event.target !== timeline && event.target.closest('input, textarea, select, [contenteditable]'))) return;
  if (event.code === 'Space' && hasOverlap() && !event.target.closest('button, a')) {
    event.preventDefault();
    togglePlay();
  }
  if (event.key === '1') chooseAngle(0);
  if (event.key === '2') chooseAngle(1);
  if (!hasOverlap()) return;
  if (!event.defaultPrevented && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    stepFrame(event.key === 'ArrowLeft' ? -1 : 1);
  }
  if (event.key.toLowerCase() === 'i') markRangePoint('in');
  if (event.key.toLowerCase() === 'o') markRangePoint('out');
});
