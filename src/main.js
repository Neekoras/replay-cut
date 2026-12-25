import './style.css';
import { loadModule } from './load-module.js';
import { SAMPLE_RATE, sharedRange } from './sync.js';
import { angleAt, insertCut, removeRedundantCuts, REPLAY_FRAME_RATE } from './cuts.js';
import { replaySections } from './timing.js';
import { bindTimelineDrag } from './timeline-drag.js';
import { bindVisualSync } from './visual-sync.js';
import { bindRecovery, hasUsableOverlap, projectTimeline } from './recovery.js';
import { bindWaveform, peaks } from './waveform.js';

const get = selector => document.querySelector(selector);
let a = get('#video-a');
let b = get('#video-b');
const screen = get('.screen');
const setup = get('#setup');
const pickers = [...setup.querySelectorAll('button')];
const empty = get('#empty');
const viewLabel = get('#view-label');
const angles = [...document.querySelectorAll('.angle')];
const cameraMode = get('#camera-mode');
const cameraHeading = get('.aside-heading');
const editActions = get('.edit-actions');
const stacked = matchMedia('(max-width: 830px)');
const play = get('#play');
const sound = get('#sound');
const timeline = get('#timeline');
const waves = get('#waves');
const updateWaves = bindWaveform(waves, timeline);
let savingEnabled = false;
const time = get('#time');
const offsetInput = get('#offset');
const undoAlignment = get('#undo-alignment');
let alignments = [];
let alignmentEdited = false;
const earlier = get('#earlier');
const later = get('#later');
const status = get('#status');
const sync = get('#sync');
const alignVisually = get('#align-visually');
const quickAlign = get('#quick-align');
const demo = get('#demo');
const demoClips = [
  { index: 0, name: 'Stage view', url: `${import.meta.env.BASE_URL}demo/camera-a.mp4` },
  { index: 1, name: 'Crowd view', url: `${import.meta.env.BASE_URL}demo/camera-b.mp4` },
];
const credit = get('#credit');
const record = get('#record');
const preview = get('#preview');
const undo = get('#undo');
const redo = get('#redo');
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
const exportSummary = get('#export-summary');
const frameChoice = get('#frame-choice');
const exportShape = get('#export-shape');
const frameSize = () => exportShape.value === 'portrait' ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
const audioChoice = get('#audio-choice');
const silentExport = get('#silent-export');
const audioNote = get('#audio-note');
const renderProgress = get('#render-progress');
const precision = get('#precision');
const encoderWarning = get('#encoder-warning');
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
const timingEpsilon = 1e-9;
const editTimingConflict = 'This alignment would put a saved cut, range, or undo step outside shared playback. Choose samples that keep those moments in both clips.';

let offset = 0;
let manualAlignment = false;
let range = { start: 0, end: 0 };
let operation = null;
let frame = 0;
let playback = 0;
let referenceActive = false;
let starting = null;
let pausedTargets = [];
let nextFollowerSeek = 0;
let cuts = [];
let selectedCut = null;
let history = [];
let future = [];
let recording = false;
let previewing = false;
let exportJob = null;
let renderNumber = 0;
let trim = { start: 0, end: null };
let rangePlayback = null;
let slow = null;
let dragReadout = '';
const missingAngleHint = 'Choose the other angle to sync this clip.';
let syncMessage = status.textContent;

const clipsReady = () => sources.every(source => source?.ready);
const hasOverlap = () => clipsReady() && hasUsableOverlap(range);
const chooseClip = index => angles[index].querySelector('input').click();
const recovery = bindRecovery(get('#recovery'), get('#relink'), {
  demoClips,
  onChoose(index, acceptClip) {
    // Bind the intended save to this picker only, including across cancellation.
    const input = angles[index].querySelector('input').cloneNode(false);
    input.addEventListener('change', () => {
      const file = input.files[0];
      if (file) stageSources([{ index, file, name: file.name, acceptClip }]);
    }, { once: true });
    input.click();
  },
  onDemo: stageSources,
  onRelinkError: announceSync,
  onSaveChange: updateLeaveGuard,
  onExit: () => (setup.hidden ? (hasOverlap() ? play : alignVisually) : pickers[0]).focus({ preventScroll: true }),
});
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
  waves.style.setProperty('--playhead', `${duration ? 100 * position / duration : 0}%`);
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

function announceExport(message, percent = null) {
  renderProgress.hidden = percent === null;
  if (percent !== null) renderProgress.setAttribute('value', percent);
  exportStatus.hidden = !message;
  exportStatus.classList.toggle('single-digit', percent !== null && percent < 10);
  if (exportStatus.textContent !== message) exportStatus.textContent = message;
}

function refreshStatus() {
  pickers.forEach((button, index) => {
    const checking = [...pendingSources].some(request => request.clips.some(clip => clip.index === index));
    const name = angles[index].querySelector('.clip-name').textContent;
    const label = checking ? 'Checking…' : sourceErrors[index] ? 'Try again' : sources[index]?.ready ? name : 'Choose clip';
    button.querySelector('span').textContent = label;
    button.title = sources[index]?.ready ? name : '';
  });
  const loading = [...pendingSources].map(request => request.label);
  const errors = sourceErrors.filter(Boolean);
  const hideSync = loading.length || (errors.length && syncMessage === missingAngleHint);
  const message = [...loading, ...errors, hideSync ? '' : syncMessage].filter(Boolean).join(' ');
  if (status.textContent !== message) status.textContent = message;
}

function announceSync(message, { offerAlignment = false } = {}) {
  quickAlign.hidden = !offerAlignment;
  syncMessage = message;
  refreshStatus();
}

const movieReview = get('#movie-review');
const movie = movieReview.querySelector('video');
const movieError = movieReview.querySelector('p');
const reviewButton = document.createElement('button');
reviewButton.type = 'button';
reviewButton.textContent = 'Watch MP4';
reviewButton.hidden = true;
reviewButton.setAttribute('aria-haspopup', 'dialog');
download.after(reviewButton);
reviewButton.addEventListener('click', () => {
  stop();
  movieError.hidden = true;
  movie.hidden = false;
  movie.src = download.href;
  movieReview.showModal();
});
movie.addEventListener('error', () => {
  if (!movieReview.open) return;
  movieReview.querySelector('button').focus();
  movie.hidden = true;
  movieError.hidden = false;
});
movieReview.addEventListener('close', () => {
  if (movieReview.open) return;
  movie.pause();
  movie.removeAttribute('src');
  movie.load();
});

function clearDownload() {
  if (movieReview.open) movieReview.close();
  reviewButton.hidden = true;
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
  refreshRangeDuration();
  drawRange(trim.start, trimEnd());
}

function refreshRangeDuration() {
  const sourceLength = trimmedDuration();
  const outputLength = outputDuration();
  rangeDuration.textContent = `${formatTime(sourceLength, 3)} selected${outputLength > sourceLength + 1e-9
    ? ` · ${formatTime(outputLength, 3)} output` : ''}`;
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
    trim = start === 0 && end === null ? { start, end } : {
      start, end,
      startAnchor: start === trim.start ? trim.startAnchor : undefined,
      endAnchor: end === trim.end ? trim.endAnchor : undefined,
    };
    clearDownload();
  }
  announceRange('');
  refreshRange();
  refreshEdit();
}

let slowDefaults = [];
function slowValues() {
  return [slowStart.valueAsNumber, slowEnd.valueAsNumber, slowRate.value];
}

function refreshSlow() {
  slowStart.value = (slow?.start ?? trim.start).toFixed(3);
  slowEnd.value = (slow?.end ?? Math.min(trim.start + 1, trimEnd())).toFixed(3);
  slowRate.value = slow?.rate ?? 0.5;
  slowDefaults = slowValues();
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
  refreshRangeDuration();
  refreshEdit();
}

function placeRecordButton() {
  const nearCameras = recording && stacked.matches;
  if (nearCameras === (record.parentElement === cameraHeading)) return;
  const focused = document.activeElement === record;
  if (nearCameras) cameraHeading.append(record);
  else editActions.prepend(record);
  if (focused) record.focus({ preventScroll: true });
}
stacked.addEventListener('change', placeRecordButton);

function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = true;
}

exportShape.addEventListener('change', () => {
  clearDownload();
  checkEncoder();
  refreshEdit();
});

silentExport.addEventListener('change', () => {
  clearDownload();
  refreshEdit();
});

const pendingEdits = get('#pending-edits');
let interruptedDraft = '';

function hasCutDraft() {
  return selectedCut && (cutTime.valueAsNumber !== Number(selectedCut.time.toFixed(3)) ||
    Number(cutAngle.value) !== selectedCut.angle);
}

function allowCutChange(action) {
  return !hasCutDraft() || window.confirm(`${action}? This discards the unsaved cut time and camera changes. Cancel to keep editing.`);
}

function hasRangeDraft() {
  return rangeIn.valueAsNumber !== Number(trim.start.toFixed(3)) ||
    rangeOut.valueAsNumber !== Number(trimEnd().toFixed(3));
}

function hasSlowDraft() {
  return slowValues().some((v, i) => v !== slowDefaults[i]);
}

function draftActions({ details = false } = {}) {
  const actions = [];
  if (hasOverlap()) {
    if (hasRangeDraft()) {
      actions.push(details ? `Range: ${rangeIn.value || '—'} to ${rangeOut.value || '—'} s` : 'Apply range');
    }
    if (hasSlowDraft()) {
      actions.push(details ? `Slow motion: ${slowStart.value || '—'} to ${slowEnd.value || '—'} s at ${slowRate.value}×` : 'Apply slow motion');
    }
    if (hasCutDraft()) {
      actions.push(details ? `Cut: ${cutTime.value || '—'} s, Angle ${Number(cutAngle.value) + 1}` : 'Save cut');
    }
  }
  return actions;
}

function saveProject() {
  if (!savingEnabled || !clipsReady() || operation) return;
  const drafts = {};
  if (hasOverlap()) {
    if (hasRangeDraft()) drafts.range = [rangeIn.value, rangeOut.value];
    if (hasSlowDraft()) drafts.slow = [slowStart.value, slowEnd.value, slowRate.value];
    if (hasCutDraft()) {
      drafts.index = cuts.indexOf(selectedCut);
      drafts.cut = [cutTime.value, cutAngle.value];
    }
  }
  const shape = exportShape.value;
  const silent = silentExport.checked;
  const changed = manualAlignment || alignmentEdited || history.length || future.length ||
    cuts.length || hasTrim(trim) || slow || Object.keys(drafts).length || shape !== 'landscape' || silent;
  recovery.save(changed ? {
    offset, manual: manualAlignment, cuts, trim, slow, drafts, shape, silent,
    alignmentEdited, history, future, alignments,
  } : null);
}

function updateLeaveGuard(drafts = draftActions()) {
  const unsavedHistory = (future.length || alignmentEdited) && !recovery.historySaved;
  if (interruptedDraft || drafts.length || manualAlignment || history.length || unsavedHistory || cuts.length || hasTrim(trim) || slow || exportJob || !download.hidden) {
    window.addEventListener('beforeunload', warnBeforeLeaving);
  } else {
    window.removeEventListener('beforeunload', warnBeforeLeaving);
  }
}

function describeDrafts() {
  saveProject();
  const drafts = draftActions();
  updateLeaveGuard(drafts);
  const actions = recording || operation || exportJob ? [] : drafts;
  const message = actions.length ? `Before exporting, use ${actions.join(', ')} to include these changes.${download.hidden ? '' : ' Watch and Download still use the last export.'}` : interruptedDraft;
  if (pendingEdits.textContent !== message) pendingEdits.textContent = message;
  const descriptions = [!exportSummary.hidden && exportSummary.id, message && pendingEdits.id].filter(Boolean);
  if (descriptions.length) exportButton.setAttribute('aria-describedby', descriptions.join(' '));
  else exportButton.removeAttribute('aria-describedby');
  for (const control of [download, reviewButton]) {
    if (message) control.setAttribute('aria-describedby', pendingEdits.id);
    else control.removeAttribute('aria-describedby');
  }
}
for (const form of [rangeForm, slowForm, cutEditor]) form.addEventListener('input', describeDrafts);

function refreshEdit() {
  refreshSyncControls();
  const ready = hasOverlap() && !operation && !exportJob;
  quickAlign.disabled = alignVisually.disabled = !clipsReady() || !!exportJob;
  earlier.disabled = later.disabled = !clipsReady() || !!operation || !!exportJob;
  record.disabled = !ready;
  preview.disabled = !ready || !cuts.length || recording;
  undo.disabled = !ready || !history.length;
  redo.disabled = !ready || !future.length || !projectEdit(future.at(-1), range);
  undoAlignment.hidden = !alignments.length;
  undoAlignment.disabled = earlier.disabled;
  const tooLong = outputDuration() > exportLimit + 1e-9;
  frameChoice.hidden = audioChoice.hidden = !hasOverlap();
  exportShape.disabled = !ready || recording;
  const { width, height } = frameSize();
  const missingAudio = sources[0]?.hasAudio === false;
  silentExport.closest('label').hidden = missingAudio;
  silentExport.disabled = !ready || recording || missingAudio;
  audioNote.textContent = missingAudio ? 'Silent MP4: Angle 1 has no audio track.'
    : silentExport.checked ? 'The MP4 will have no audio track.'
    : 'The MP4 uses Angle 1 audio when available, even if the preview is muted.';
  exportButton.disabled = !exportJob && (!ready || tooLong || recording);
  exportButton.textContent = exportJob ? 'Cancel export' : 'Export MP4';
  exportSummary.hidden = !hasOverlap() || !!exportJob || recording || !download.hidden;
  exportSummary.textContent = tooLong && trimmedDuration() > exportLimit + 1e-9
    ? 'Shorten the export range until the output is 60 seconds or less.'
    : tooLong ? 'Slow motion puts the output over 60 seconds. Shorten the range, increase the speed, or remove slow motion.'
    : `Starts on Angle ${angleAt(cuts, trim.start + 1e-9) + 1} · ${outputDuration().toFixed(2)} s · ${width}×${height}`;
  record.textContent = recording ? 'Stop recording' : 'Record cuts';
  record.setAttribute('aria-pressed', recording);
  placeRecordButton();
  preview.setAttribute('aria-pressed', previewing && !recording);
  const mode = recording ? 'Recording: Choose an angle to save a switch.' : 'Camera buttons preview only.';
  cameraMode.hidden = !hasOverlap();
  cameraMode.dataset.recording = recording;
  if (cameraMode.textContent !== mode) cameraMode.textContent = mode;
  cutEditor.hidden = !ready || recording || !selectedCut || selectedCut.time >= replayDuration();
  describeDrafts();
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
    : tooLong ? 'Check the output duration in Export range.'
    : previewing && cuts.length ? 'Previewing the saved edit. Select a switch to change it.'
    : cuts.length ? 'Preview the saved switches before exporting.'
    : 'Record your angle switches to make a replay you can share.';
}

function rememberEdit() {
  future = [];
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

function selectCut(cut, moving = false) {
  const changed = cut !== selectedCut;
  if ((moving || changed) && !allowCutChange(moving ? 'Move the saved cut' : 'Select another cut')) return false;
  if (!recording) stop();
  selectedCut = cut;
  markSelectedCut();
  if (changed || moving) refreshCutFields();
  previewing = true;
  seek(range.start + cut.time);
  showAngle(cut.angle);
  refreshEdit();
  return true;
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
    if (!selectCut(cut, true)) {
      place(cut.time);
      return;
    }
    updateSelectedCut({ ...cut, time: position });
    cutTrack.children[cuts.indexOf(selectedCut)]?.focus({ preventScroll: true });
  };
  place(cut.time);
  // A canceled drag can still produce a click on the original marker.
  let dragged = false;
  marker.addEventListener('pointerdown', () => { dragged = false; });
  bindTimelineDrag(marker, cutTrack, { getTime: () => cut.time, getDuration: replayDuration, constrain, update,
    commit(position) {
      dragged = true;
      commit(position);
    },
  });
  bindHandleKeys(marker, direction => commit(constrainCutMove(cut, cut.time + direction * frameDuration)));
  marker.addEventListener('click', event => {
    if (!dragged || event.detail === 0) selectCut(cut);
  });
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
  if (bounded !== selectedCut.time && allowCutChange('Move the saved cut')) {
    updateSelectedCut({ ...selectedCut, time: bounded });
  }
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
  if (replacement) {
    replacement = { time: replacement.time, angle: replacement.angle,
      anchor: replacement.time === selectedCut.time ? selectedCut.anchor : undefined };
  }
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
  reviewButton.disabled = true;
  const settings = {
    ...frameSize(),
    silent: silentExport.checked,
    sources: [...sources], offset, cuts, overlapStart: range.start,
    sections: replaySections(trim.start, trimEnd(), slow),
  };
  const job = new AbortController();
  exportJob = job;
  const { signal } = job;
  refreshEdit();
  announceExport('Preparing MP4…');
  try {
    const { exportReplay } = await loadModule(() => import('./export.js'), signal);
    const result = await exportReplay({ ...settings, signal,
      onProgress: progress => {
        if (exportJob !== job || signal.aborted) return;
        const percent = Math.floor(progress * 100);
        announceExport(`Rendering MP4… ${percent}%`, percent);
      },
    });
    signal.throwIfAborted();
    // Keep a finished render available until its replacement is actually ready.
    const nextUrl = URL.createObjectURL(result);
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    clearDownload();
    download.download = `replay-cut-${stamp}-${++renderNumber}.mp4`;
    download.href = nextUrl;
    movieReview.classList.toggle('portrait', settings.height > settings.width);
    encoderWarning.hidden = true;
    download.hidden = false;
    reviewButton.hidden = false;
    announceExport('MP4 ready to download.');
  } catch (error) {
    const message = signal.aborted ? 'Export canceled.' : `Could not export: ${error.message}`;
    announceExport(download.hidden ? message : `${message} Previous MP4 still available.`);
  } finally {
    reviewButton.disabled = false;
    exportJob = null;
    refreshEdit();
  }
}

function stop() {
  playback++;
  referenceActive = false;
  pausedTargets = [];
  starting?.abort();
  starting = null;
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
  if (rangePlayback || starting) stop();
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
  nextFollowerSeek = performance.now() + 1000;
  pausedTargets = a.paused ? [referenceTime, Math.max(0, referenceTime - offset)] : [];
  a.currentTime = referenceTime;
  b.currentTime = Math.max(0, referenceTime - offset);
  if (!a.paused) setPlaybackRates(speedAt(referenceTime));
  refreshTime(clamp(referenceTime - range.start, 0, replayDuration()));
}

function refresh({ playbackFailed = false, reconnected = false } = {}) {
  const ready = clipsReady();
  const available = hasOverlap();
  refreshSyncControls();
  play.disabled = timeline.disabled = !available;
  sound.disabled = !available || sources[0]?.hasAudio === false;
  get('#silent-replay').hidden = sources[0]?.hasAudio !== false;
  timeline.max = available ? range.end - range.start : 1;
  screen.dataset.ready = available;
  const focusSetup = setup.contains(document.activeElement);
  setup.hidden = ready;
  empty.hidden = !ready || available;
  viewLabel.hidden = !available;
  angles.forEach(angle => { angle.querySelector('.cut').disabled = !available; });
  if (playbackFailed) {
    cutList.hidden = cutTrack.hidden = true;
  } else if (reconnected) {
    // The edit hasn't changed. Keep unapplied cut, range and speed inputs.
    cutList.hidden = cutTrack.hidden = !cutList.childElementCount;
  } else {
    renderCuts();
    refreshRange();
    refreshSlow();
  }
  refreshEdit();
  refreshTime();
  if (ready && focusSetup) (available ? play : alignVisually).focus();
}

function refreshSyncControls() {
  offsetInput.disabled = sync.disabled = !clipsReady() || !!operation || !!exportJob;
}

const hasTrim = trim => trim.start !== 0 || trim.end !== null;

function projectEdit(edit, nextRange) {
  // Redo may still be expressed in a different overlap until it can be applied.
  const source = edit.offset === undefined ? range : sharedRange(a.duration, b.duration, edit.offset);
  return projectTimeline(edit, source, nextRange, b.duration);
}

function projectHistory(nextRange) {
  // Current and Undo snapshots share one origin. Reuse each immutable cut
  // within this alignment only; Redo has its own offset per snapshot.
  const projectedCuts = new Map();
  const projected = [];
  for (const edit of [{ cuts, trim, slow }, ...history]) {
    const step = projectTimeline(edit, range, nextRange, b.duration, projectedCuts);
    if (!step) return null;
    projected.push(step);
  }
  return projected;
}

function applyOffset(nextOffset, referenceTime = null, { manual = true, newClips = false, initial = false, reverting = false } = {}) {
  const nextRange = sharedRange(a.duration, b.duration, nextOffset);
  const rangeChanged = nextRange.start !== range.start || nextRange.end !== range.end;
  const projected = rangeChanged ? projectHistory(nextRange) : null;
  if (rangeChanged && !projected) {
    offsetInput.value = offset.toFixed(3);
    announceSync(editTimingConflict);
    return false;
  }
  if (!newClips && rangeChanged && draftActions().length &&
      !window.confirm('This alignment changes the overlap. Discard unapplied edits and use it? Cancel to keep editing.')) {
    offsetInput.value = offset.toFixed(3);
    announceSync('Kept the current alignment and unapplied edits.');
    return false;
  }
  stop();
  recording = false;
  if (offset !== nextOffset) {
    // The first automatic match is the starting point, not an autosave on its own.
    if (!newClips && !initial) alignmentEdited = true;
    if (reverting) alignments.pop();
    else if (!newClips) alignments.push({ offset, manual: manualAlignment });
    exportJob?.abort();
    clearDownload();
  }
  if (projected) {
    // Keep every edit on its original Angle 1 source moment, including edits
    // that can be restored with Undo. The untrimmed default follows the overlap.
    const selectedIndex = cuts.indexOf(selectedCut);
    ({ cuts, trim, slow } = projected[0]);
    selectedCut = cuts[selectedIndex] ?? null;
    history = projected.slice(1);
  }
  manualAlignment = manual;
  offset = nextOffset;
  offsetInput.value = offset.toFixed(3);
  range = nextRange;
  updateWaves(sources, range, offset);
  // A retry with the same overlap needs no field reset. New clips always do.
  if (newClips || rangeChanged) refresh();
  else refreshEdit();
  seek(Math.max(range.start, Math.min(range.end, referenceTime ?? range.start)));
  return true;
}

undoAlignment.addEventListener('click', () => {
  const previous = alignments.at(-1);
  if (previous && applyOffset(previous.offset, a.currentTime, { manual: previous.manual, reverting: true })) {
    announceSync(`Previous alignment restored. Angle 2 offset: ${offset.toFixed(3)} s.`);
  }
});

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

function restartFollower(target, rate) {
  const attempt = playback;
  const follower = b;
  follower.pause();
  setPlaybackRates(rate);
  follower.currentTime = Math.max(0, target);
  const resume = () => {
    if (attempt !== playback || a.paused || follower !== b) return;
    follower.play().catch(() => {
      if (attempt !== playback) return;
      stop();
      announceSync('Angle 2 stopped early. Press Play to resume both angles.');
    });
  };
  if (follower.seeking) follower.addEventListener('seeked', resume, { once: true, signal: sources[1].controller.signal });
  else resume();
}

function handleInterruption() {
  if (!referenceActive || !a.paused || a.ended || a.error || visualSync.active) return false;
  stop();
  positionVideos(a.currentTime);
  return true;
}

function updatePlayback() {
  // A frame can run before the browser delivers pause. Don't restart a loop then.
  if (handleInterruption()) return false;
  if (finishIfAtEnd()) return false;
  const rate = speedAt(a.currentTime);
  if (!a.seeking && !b.seeking) {
    const target = a.currentTime - offset;
    const drift = target - b.currentTime;
    // A seek can take longer than the lag it tries to fix. Give the muted
    // follower time to catch up without repeatedly restarting its decoder.
    const gap = Math.abs(drift);
    const now = performance.now();
    if (gap > 0.65 && now >= nextFollowerSeek) {
      nextFollowerSeek = now + 2000;
      restartFollower(target, rate);
    } else {
      // Use a few stable speeds: changing rate every frame can itself stall WebKit.
      const correction = gap > 0.12 ? 0.25 : 0;
      setPlaybackRates(rate, Math.max(0.25, rate + Math.sign(drift) * correction));
    }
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
  if (starting || !a.paused) {
    stop();
    return;
  }
  startPlayback(a.currentTime >= range.end - 0.05 ? range.start : a.currentTime);
}

function waitForSeek(video, signal) {
  if (!video.seeking) return Promise.resolve();
  return new Promise((resolve, reject) => {
    video.addEventListener('seeked', () => { if (!video.seeking) resolve(); }, { signal });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

async function startPlayback(start, selection = null) {
  starting?.abort();
  starting = null;
  cancelAnimationFrame(frame);
  referenceActive = false;
  if (selection) {
    a.pause();
    b.pause();
  }
  if (selection || start !== a.currentTime || Math.abs(start - offset - b.currentTime) > 0.001) {
    positionVideos(start);
  }
  setPlaybackRates(speedAt(start));
  rangePlayback = selection;
  loopRange.setAttribute('aria-pressed', selection?.loop === true);
  const attempt = ++playback;
  play.textContent = 'Pause';
  const controller = new AbortController();
  starting = controller;
  const timer = setTimeout(() => {
    if (attempt !== playback) return;
    stop();
    announceSync('Playback timed out. Try Play again or choose another clip.');
  }, 5000);
  try {
    // WebKit can report playing while the decoder is still seeking and then
    // leave its clock frozen. Start both clocks from settled positions.
    if (a.seeking || b.seeking) {
      await Promise.all(videos.map(video => waitForSeek(video, controller.signal)));
      if (attempt !== playback) return;
    }
    pausedTargets = [];
    // A muted decoder may report playing well before its clock moves after
    // scrubbing. Give it a bounded head start before releasing the audio.
    const origin = b.currentTime;
    const deadline = performance.now() + 1000;
    await b.play();
    while (attempt === playback && b.currentTime === origin && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (attempt !== playback) return;
    starting = null;
    referenceActive = true;
    await a.play();
    if (attempt === playback) tick();
  } catch (error) {
    if (attempt !== playback) return;
    if (error?.name === 'AbortError' && handleInterruption()) return;
    stop();
    announceSync('Playback could not start. Try Play again or choose another clip.');
  } finally {
    clearTimeout(timer);
    controller.abort();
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
    return reason === 'TIMEOUT' ? 'Demo clips took too long to load. Try Load demo again or choose your own clips.'
      : 'Demo clips are missing. Run npm run demo in the project, or choose your own clips.';
  }
  const current = sources[clip.index];
  const retained = current?.ready ? ' Your current clip was kept.' : '';
  const recovering = clip.acceptClip || (current?.error && current.file && savingEnabled);
  const timeline = "could not prepare the clip's timeline.";
  // Only fixed stage labels leave the decoder. Native errors can contain local paths.
  const [problem, action] = {
    'TRACK-GAP': [timeline, 'Use an H.264 MP4 with video and audio starting at zero.'],
    INSPECT: [timeline, 'Check that the file is fully downloaded.'],
    SEEK: [timeline, 'Keep this tab open and choose the same original once more.'],
    METADATA: ['needs a playable video file with a known duration.', 'Check that the full clip plays in Files.'],
    TIMEOUT: ['took too long to load.', 'Download the file locally and try again.'],
    DECODE: ['could not play.', 'Try an H.264 MP4.'],
  }[reason];
  const advice = recovering && reason !== 'SEEK'
    ? 'To recover this edit, choose the same original from local storage, not a converted copy.' : action;
  return `Angle ${clip.index + 1} ${problem} [${reason}] ${advice}${retained}`;
}

function reconnectsOriginal({ index, file, video }) {
  const failed = sources[index];
  return savingEnabled && failed?.error && failed.file && file &&
    failed.file.name === file.name && failed.file.size === file.size &&
    failed.file.lastModified === file.lastModified && failed.duration === video.duration;
}

function confirmReplacement(clips) {
  const losses = [];
  if (interruptedDraft || draftActions().length) losses.push('Unapplied edits will be cleared.');
  if (visualSync.active || manualAlignment || alignmentEdited || cuts.length || history.length || hasTrim(trim) || slow) {
    losses.push('Your edit and alignment will be cleared.');
  }
  if (future.length) losses.push('Redo history will be cleared.');
  if (exportShape.value !== 'landscape' || silentExport.checked) losses.push('MP4 settings will reset.');
  if (exportJob) losses.push('The current export will stop.');
  if (!download.hidden) losses.push('The MP4 download link will be removed.');
  if (!losses.length) return true;
  const action = clips.length === 2 ? 'Replace both clips with the demo' : `Replace Angle ${clips[0].index + 1}`;
  return window.confirm(`${action}? ${losses.join(' ')} Cancel to keep your replay.`);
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
      reject('METADATA');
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
          reject('SEEK');
          return;
        }
        clip.clockProbes.shift();
      }
      clip.ready = true;
      clearTimeout(clip.timeout);
      if (clips.every(clip => clip.ready && !clip.video.error)) {
        // Firefox can deliver another media event inside the native confirmation.
        if (request.deciding) return;
        request.deciding = true;
        const reconnect = clips.length === 1 && reconnectsOriginal(clip);
        const accepted = reconnect || confirmReplacement(clips);
        if (signal.aborted) return;
        // Another tab can save a competing pair during the confirmation.
        if (!accepted || (clip.acceptClip && !clip.acceptClip(clips))) {
          finishSourceRequest(request);
          refreshStatus();
          return;
        }
        finishSourceRequest(request, true);
        commitSources(clips, reconnect);
      }
    };
    clip.timeout = setTimeout(() => reject('TIMEOUT'), sourceLoadTimeout);
    video.addEventListener('loadedmetadata', () => {
      if (!checkMetadata() || clip.probeStart === undefined) return;
      // Metadata preload may not deliver a first frame until a seek is requested.
      clip.clockProbes = [Math.min(0.25, (video.duration + clip.probeStart) / 2), clip.probeStart];
      clip.clockTarget = clip.clockProbes[0];
      video.currentTime = clip.clockTarget;
    }, { signal });
    video.addEventListener('loadeddata', checkFrame, { signal });
    video.addEventListener('canplay', checkFrame, { signal });
    video.addEventListener('error', () => reject('DECODE'), { signal });
    const load = async () => {
      try {
        if (clip.file) {
          const { normalizeSourceClock } = await import('./source-clock.js');
          const { file, audioStart = 0, videoStart = 0, hasAudio } = await normalizeSourceClock(clip.file, signal);
          clip.hasAudio = hasAudio;
          if (signal.aborted) return;
          // WebKit can pass a staged seek and then clamp the same seek after
          // the clip is committed. Keep the current edit for known unsafe gaps.
          const webkit = /AppleWebKit\//.test(navigator.userAgent) && !/\b(?:Chrome|Chromium)\//.test(navigator.userAgent);
          if (webkit && (audioStart > 0.002 || videoStart > frameDuration)) {
            reject('TRACK-GAP');
            return;
          }
          if (file !== clip.file) {
            const url = URL.createObjectURL(file);
            URL.revokeObjectURL(clip.url);
            Object.assign(clip, { url, file });
          }
          const trackGap = Math.max(audioStart, videoStart > frameDuration ? videoStart : 0);
          if (webkit) {
            // Eager local blob loading can fail on the first seek in WebKit.
            // Prove the staged decoder can also seek back before replacing an angle.
            video.preload = 'metadata';
            // With AAC priming, WebKit may clamp zero to the first video sample.
            clip.probeStart = Math.max(0, videoStart);
            video.addEventListener('seeked', checkFrame, { signal });
          } else if (trackGap > 0.002) {
            clip.clockProbes = [Math.min(0.25, trackGap / 2), 0];
            video.addEventListener('seeked', checkFrame, { signal });
          }
          clip.audioStartsLate = audioStart > 0;
        }
        video.src = clip.url;
        video.load();
      } catch {
        reject('INSPECT');
      }
    };
    void load();
  }
}

let encoderProbe = 0;
async function checkEncoder() {
  // Keep this hint independent of the export library's cached encoder decisions.
  const probe = ++encoderProbe;
  encoderWarning.hidden = true;
  if (typeof VideoEncoder === 'undefined') {
    encoderWarning.hidden = false;
    return;
  }
  try {
    const profiles = ['avc1.42E01F', 'avc1.4D401F', 'avc1.64001F'];
    const results = await Promise.all(profiles.map(codec => VideoEncoder.isConfigSupported({
      codec, ...frameSize(), framerate: REPLAY_FRAME_RATE, bitrate: 5_000_000,
    })));
    if (probe === encoderProbe && download.hidden) encoderWarning.hidden = results.some(result => result.supported);
  } catch {
    // An inconclusive probe leaves the real export check in charge.
  }
}

function restoreProject(edit) {
  // Restore the original alignment first; cuts and drafts are overlap-relative.
  applyOffset(edit.offset, null, { manual: edit.manual, newClips: true });
  ({ cuts, trim, slow, history, future, alignments, alignmentEdited } = edit);
  exportShape.value = edit.shape;
  silentExport.checked = edit.silent;
  selectedCut = edit.drafts.cut ? cuts[edit.drafts.index] : null;
  previewing = true;
  refresh();
  const { drafts } = edit;
  if (drafts.range) [rangeIn.value, rangeOut.value] = drafts.range;
  if (drafts.slow) [slowStart.value, slowEnd.value, slowRate.value] = drafts.slow;
  if (drafts.cut) [cutTime.value, cutAngle.value] = drafts.cut;
  refreshEdit();
  announceSync(hasOverlap() ? 'Saved alignment restored.' : 'Saved alignment restored. This offset leaves no shared playback time.');
}

function resetProject() {
  alignments = [];
  alignmentEdited = false;
  savingEnabled = false;
  interruptedDraft = '';
  manualAlignment = false;
  visualSync.close();
  stop();
  cancelSync();
  exportJob?.abort();
  clearDownload();
  cuts = [];
  selectedCut = null;
  history = [];
  future = [];
  trim = { start: 0, end: null };
  slow = null;
  announceRange('');
  announceSlow('');
  recording = previewing = false;
}

function commitSources(clips, reconnect) {
  if (!reconnect) resetProject();
  for (const { index, name, url, file, video, audioStartsLate, hasAudio } of clips) {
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
    const source = { url, file, index, duration: video.duration, audioStartsLate, hasAudio, controller: new AbortController(), ready: true };
    sources[index] = source;
    const angle = angles[index];
    const canvas = angle.querySelector('canvas');
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    angle.querySelector('.clip-name').textContent = name;
    bindClip(video, source);
    drawThumbnail(index);
  }
  credit.hidden = !sources.some(source => source && !source.file);
  const durations = videos.map(video => video.duration);

  if (reconnect) {
    // Reopening the same pair normally means start over. A decoder retry
    // instead keeps the live timeline, including changes that couldn't save.
    if (clipsReady()) {
      interruptedDraft = '';
      const time = clips[0].index === 0 ? b.currentTime + offset : a.currentTime;
      updateWaves(sources, range, offset);
      refresh({ reconnected: true });
      seek(clamp(time, range.start, range.end));
      if (!analysisLimit()) readWaves();
      announceSync('Original clip reconnected. Your edit and alignment are still here.');
    } else {
      refresh({ playbackFailed: true });
      announceSync(sources.find(source => source?.error).error);
    }
  } else if (clipsReady()) {
    get('aside').append(get('#recovery'));
    const edit = recovery.open(sources, durations);
    if (edit) restoreProject(edit);
    else {
      exportShape.value = 'landscape';
      silentExport.checked = false;
      applyOffset(0, null, { manual: false, newClips: true });
      showAngle(0);
    }
    savingEnabled = true;
    checkEncoder();
    if (edit) {
      // Decode only for visualization; a fresh sync must not overwrite the save.
      if (!analysisLimit()) readWaves();
    } else align({ initial: true });
  } else {
    refresh();
    const activeError = sources.find(source => source?.error)?.error;
    announceSync(activeError ?? missingAngleHint);
  }
  recovery.relink(sources, durations);
}

function bindClip(video, source) {
  const { index } = source;
  const { signal } = source.controller;

  video.addEventListener('seeked', () => {
    // A rapid End → restart → Home can finish an older seek last in WebKit.
    // Reassert the latest paused target once, never chase a moving clock.
    const target = pausedTargets[index];
    if (target !== undefined && !video.seeking && video.paused && !visualSync.active) {
      pausedTargets[index] = undefined;
      if (Math.abs(video.currentTime - target) > frameDuration) {
        video.currentTime = target;
        return;
      }
    }
    drawThumbnail(index);
  }, { signal });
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
    const drafts = draftActions({ details: true });
    if (drafts.length) interruptedDraft = `Unapplied edits before playback stopped: ${drafts.join(' · ')}.`;
    source.ready = false;
    sourceErrors[index] = '';
    updateWaves(sources, range, offset);
    source.error = `Angle ${index + 1} stopped playing. [PLAYBACK] ` + (source.file && savingEnabled
      ? 'Choose the same original clip to keep your edit.' : 'Choose a replacement clip or reload the demo.');
    visualSync.close();
    stop();
    recording = false;
    cancelSync();
    exportJob?.abort();
    if (!download.hidden && !exportJob) announceExport('Previous MP4 still available.');
    refresh({ playbackFailed: true });
    announceSync(source.error);
    recovery.relink(sources, videos.map(video => video.duration));
  }, { signal });
  if (index === 0) {
    video.addEventListener('pause', handleInterruption, { signal });
    video.addEventListener('ended', finishIfAtEnd, { signal });
    video.addEventListener('timeupdate', () => {
      // Media events continue when a background tab stops getting animation frames.
      if (!visualSync.active && !video.paused && !video.seeking) updatePlayback();
    }, { signal });
  } else {
    video.addEventListener('ended', () => {
      // The follower can run ahead when the reference buffers or a tab is throttled.
      if (visualSync.active || a.paused || finishIfAtEnd()) return;
      restartFollower(a.currentTime - offset, speedAt(a.currentTime));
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

async function readSamples(source, signal) {
  const samples = await decode(source, signal);
  signal.throwIfAborted();
  source.peaks = peaks(samples);
  updateWaves(sources, range, offset);
  return samples;
}

function readWaves() {
  for (const source of sources) {
    if (!source.peaks) readSamples(source, source.controller.signal).catch(() => {
      // An undecodable audio track does not invalidate a manual alignment.
    });
  }
}

function analysisLimit() {
  if (videos.some(video => video.duration > maxAutoDuration + 0.05)) {
    return 'Auto-sync supports clips up to 60 seconds. Align visually or enter an offset.';
  }
  if (sources.some(source => source.file?.size > 150 * 1024 ** 2)) {
    return 'Auto-sync supports files up to 150 MB. Align visually or enter an offset.';
  }
}

async function align({ initial = false } = {}) {
  if (!clipsReady() || operation || visualSync.active) return;
  const limit = analysisLimit();
  if (limit) return announceSync(limit, { offerAlignment: initial });

  stop();
  recording = false;
  const current = new AbortController();
  operation = current;
  const { signal } = current;
  announceSync('Listening for matching audio…');
  refreshEdit();

  try {
    const samples = await Promise.all(sources.map(source => readSamples(source, signal)));
    const result = await matchInWorker(samples, signal);
    if (signal.aborted) return;
    if (result.matched) {
      if (applyOffset(result.offset, null, { manual: false, initial })) {
        announceSync(`Audio matched. Both angles share ${(range.end - range.start).toFixed(1)} seconds.`);
      }
    } else {
      announceSync('No clear audio match. Align visually or enter an offset.', { offerAlignment: initial });
    }
  } catch {
    if (!signal.aborted) announceSync('Could not read both audio tracks. Align visually or enter an offset.', { offerAlignment: initial });
  } finally {
    if (operation === current) {
      operation = null;
      refreshEdit();
    }
  }
}

const visualSync = bindVisualSync({
  videos, sources, formatTime, frameDuration,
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
    if (!projectHistory(nextRange)) return { canApply: false, message: editTimingConflict };
    const warning = future.some(edit => !projectEdit(edit, nextRange)) ? ' Some Redo steps need a wider overlap.' : '';
    return { canApply: true, message: `Overlap after alignment: ${formatTime(duration, 3)} · Offset: ${nextOffset.toFixed(3)} s.${warning}` };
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
  pickers[index].addEventListener('click', () => chooseClip(index));
  angle.querySelector('.cut').addEventListener('click', () => chooseAngle(index));
  angle.querySelector('input').addEventListener('change', event => {
    const file = event.currentTarget.files[0];
    event.currentTarget.value = '';
    if (file) stageSources([{ index, file, name: file.name }]);
  });
});

demo.addEventListener('click', () => stageSources(demoClips));
sync.addEventListener('click', () => align());
play.addEventListener('click', togglePlay);
// The exported slow section stretches the original audio, including its pitch.
a.preservesPitch = false;
record.addEventListener('click', event => {
  if (rangePlayback) stop();
  recording = !recording;
  previewing = true;
  refreshTime();
  refreshEdit();
  if (recording && stacked.matches) {
    const bottom = angles[1].querySelector('.cut').getBoundingClientRect().bottom;
    const top = screen.getBoundingClientRect().top;
    // Fit the viewer and both cameras together. On shorter screens keep the
    // transport in reach even if the top of the picture has to scroll away.
    const delta = Math.min(play.getBoundingClientRect().top, Math.max(top, bottom - innerHeight + 8));
    window.scrollBy({ top: delta, behavior: 'instant' });
    if (event.detail === 0) angles[0].querySelector('.cut').focus({ preventScroll: true });
  } else if (recording && cameraMode.getBoundingClientRect().top < 0) {
    cameraMode.scrollIntoView({ block: 'start', behavior: 'instant' });
    if (event.detail === 0) angles[0].querySelector('.cut').focus({ preventScroll: true });
  } else if (!recording && stacked.matches && event.detail === 0) {
    const box = play.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) screen.scrollIntoView({ block: 'start', behavior: 'instant' });
    play.focus({ preventScroll: true });
  }
});
preview.addEventListener('click', () => {
  if (rangePlayback) stop();
  previewing = !previewing;
  refreshTime();
  refreshEdit();
});
undo.addEventListener('click', () => restoreEdit(history, future));
redo.addEventListener('click', () => restoreEdit(future, history));

function restoreEdit(from, to) {
  const previous = from === future ? projectEdit(from.at(-1), range) : from.at(-1);
  if (!previous) return;
  // Realignment can recreate equivalent snapshots with new object identities.
  const rangeChanged = trim.start !== previous.trim.start || trim.end !== previous.trim.end;
  const speedChanged = slow?.start !== previous.slow?.start || slow?.end !== previous.slow?.end ||
    slow?.rate !== previous.slow?.rate;
  const cutsChanged = cuts.length !== previous.cuts.length || cuts.some((cut, i) =>
    cut.time !== previous.cuts[i].time || cut.angle !== previous.cuts[i].angle);
  const action = from === history ? 'Undo' : 'Redo';
  if (cutsChanged && !allowCutChange(action)) return;
  if (rangeChanged && hasRangeDraft() && !window.confirm(`${action} the range change? This discards the unapplied In and Out values. Cancel to keep editing.`)) return;
  if (speedChanged && hasSlowDraft() && !window.confirm(`${action} the speed change? This discards the unapplied slow motion settings. Cancel to keep editing.`)) return;

  from.pop();
  to.push(to === future ? { cuts, trim, slow, offset } : { cuts, trim, slow });
  if (rangePlayback || speedChanged) stop();
  clearDownload();
  const cutAnchorsChanged = !cutsChanged && cuts.some((cut, i) => {
    const restored = previous.cuts[i].anchor;
    return cut.anchor?.origin !== restored?.origin || cut.anchor?.time !== restored?.time;
  });
  if (cutsChanged || cutAnchorsChanged) {
    const selection = cutsChanged ? -1 : cuts.indexOf(selectedCut);
    const draft = selection >= 0 && [cutTime.value, cutAngle.value];
    cuts = previous.cuts;
    selectedCut = cuts[selection] ?? null;
    renderCuts();
    if (draft) [cutTime.value, cutAngle.value] = draft;
  }
  ({ trim, slow } = previous);
  if (rangeChanged) {
    announceRange('');
    refreshRange();
  }
  if (speedChanged || (rangeChanged && !slow && !hasSlowDraft())) {
    announceSlow('');
    refreshSlow();
    refreshRangeDuration();
  }
  previewing = true;
  refreshTime();
  refreshEdit();
}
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
deleteCut.addEventListener('click', () => {
  if (allowCutChange('Delete the saved cut')) updateSelectedCut(null);
});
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
  describeDrafts();
  announceSlow('Select a speed and apply to use these times.');
});
slowForm.addEventListener('submit', event => {
  event.preventDefault();
  const exact = (value, saved, selected) => [saved, selected].find(time =>
    time !== undefined && Number(time.toFixed(3)) === value) ?? value;
  const start = exact(slowStart.valueAsNumber, slow?.start, trim.start);
  const end = exact(slowEnd.valueAsNumber, slow?.end, trimEnd());
  setSlow({
    start, end,
    startAnchor: start === slow?.start ? slow.startAnchor : start === trim.start ? trim.startAnchor : undefined,
    endAnchor: end === slow?.end ? slow.endAnchor : end === trimEnd() ? trim.endAnchor : undefined,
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
  // Disabling a focused field can commit its pending value during source loss.
  if (offsetInput.disabled || !clipsReady()) {
    offsetInput.value = offset.toFixed(3);
    return;
  }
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
  if (movieReview.open) return;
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
