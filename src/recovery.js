import { REPLAY_FRAME_RATE } from './cuts.js';
import { sharedRange } from './sync.js';

const prefix = 'replay-cut:edit:1:';
const epsilon = 1e-9;
const minimumSpan = 1 / REPLAY_FRAME_RATE - epsilon;
export const hasUsableOverlap = ({ start, end }) => end - start >= 0.05 - epsilon;

function projectMoment({ origin, time }, range, durationB, cut = false) {
  // Compare in the authored coordinates before rounding the projection. An
  // endpoint may reach Out, but a switch there would have no playback time.
  const first = range.start - origin;
  const last = range.end - origin;
  // Decimal input can land one rounding step outside an inclusive boundary
  // (0.130 - 0.010 > 0.120). Out can also be a small difference between
  // durationB and a negative offset, so account for the original scale.
  const roundoff = boundary => Math.min(1e-10, 2 * Number.EPSILON * Math.max(origin, time, boundary));
  if (time < first && first - time > roundoff(range.start)) return null;
  const outError = roundoff(Math.max(range.end, durationB));
  if (cut ? last - time <= outError : time - last > outError) return null;
  const length = range.end - range.start;
  if (time >= last) return length;
  const projected = Math.max(0, Math.min(length, time - first));
  return cut && projected >= length ? null : projected;
}

const spanRounding = time => Number.EPSILON * Math.max(1, time);

export function projectTimeline(edit, source, nextRange, durationB = source.end, projectedCuts) {
  if (source.start === nextRange.start && source.end === nextRange.end) return edit;
  const usable = hasUsableOverlap(nextRange);
  const length = nextRange.end - nextRange.start;
  // Keep each moment in the overlap coordinates in which it was authored.
  // Adding the origin to the time would itself round the source coordinate.
  const anchor = time => ({ origin: source.start, time });
  function projectSpan(span) {
    if (!usable) return null;
    const sourceEnd = span.end ?? (source.end - source.start);
    const startAnchor = span.startAnchor ?? anchor(span.start);
    const endAnchor = span.endAnchor ?? anchor(sourceEnd);
    let start = projectMoment(startAnchor, nextRange, durationB);
    let end = projectMoment(endAnchor, nextRange, durationB);
    if (start === null || end === null) return null;
    if (end - start < minimumSpan) {
      if (sourceEnd - span.start < minimumSpan) return null;
      // Translation can lose a final bit of a valid span. Containment above
      // stays strict; any correction is bounded by the target overlap.
      const rounding = spanRounding(Math.max(end, endAnchor.time));
      end = Math.min(length, end + rounding);
      if (end - start < minimumSpan) start = Math.max(0, start - rounding);
      if (end - start < minimumSpan) return null;
    }
    return { ...span, start, end, startAnchor, endAnchor };
  }
  const trim = edit.trim.start === 0 && edit.trim.end === null ? edit.trim : projectSpan(edit.trim);
  const slow = edit.slow && projectSpan(edit.slow);
  if (!trim || (edit.slow && !slow)) return null;
  const cuts = [];
  for (const cut of edit.cuts) {
    let projected = projectedCuts?.get(cut);
    if (!projected) {
      const original = cut.anchor ?? anchor(cut.time);
      const time = usable ? projectMoment(original, nextRange, durationB, true) : null;
      if (time === null) return null;
      projected = { ...cut, time, anchor: original };
      projectedCuts?.set(cut, projected);
    }
    if (cuts.length && projected.time <= cuts[cuts.length - 1].time) return null;
    cuts.push(projected);
  }
  return { cuts, trim, slow };
}

const validAnchor = anchor => anchor && Number.isFinite(anchor.origin) && anchor.origin >= 0 &&
  Number.isFinite(anchor.time) && anchor.time >= 0;

function validSpanAnchors(span, range, length, durationB) {
  const { start, end, startAnchor, endAnchor } = span;
  if ((startAnchor !== undefined && !validAnchor(startAnchor)) ||
      (endAnchor !== undefined && (end === null || !validAnchor(endAnchor)))) return false;
  const projectedStart = startAnchor === undefined ? start : projectMoment(startAnchor, range, durationB);
  const projectedEnd = endAnchor === undefined ? end ?? length : projectMoment(endAnchor, range, durationB);
  if (projectedStart === null || projectedEnd === null) return false;
  // Editing one endpoint may leave the other's rounding correction in place.
  // The overlap's source end bounds the scale of that correction.
  const rounding = spanRounding(range.end);
  return start <= projectedStart && start >= Math.max(0, projectedStart - rounding) &&
    (end === null || (end >= projectedEnd && end <= Math.min(length, projectedEnd + rounding)));
}

function validTimeline(edit, range, durationB) {
  const length = hasUsableOverlap(range) ? range.end - range.start : 0;
  const { cuts, trim, slow } = edit ?? {};
  const inside = time => Number.isFinite(time) && time >= 0 && time <= length;
  const span = value => {
    const end = value.end === null ? length : value.end;
    return inside(value.start) && inside(end) && end - value.start >= minimumSpan && validSpanAnchors(value, range, length, durationB);
  };
  if (!trim) return false;
  const defaultTrim = trim.start === 0 && trim.end === null;
  if (defaultTrim ? trim.startAnchor !== undefined || trim.endAnchor !== undefined : !span(trim)) return false;
  if (slow !== null && (!slow || !Number.isFinite(slow.end) || !span(slow) || ![0.25, 0.5, 0.75].includes(slow.rate))) return false;
  return Array.isArray(cuts) && cuts.every((cut, i) =>
    cut && inside(cut.time) && cut.time < length && (!i || cut.time > cuts[i - 1].time) && cut.angle === (i + 1) % 2 &&
    (cut.anchor === undefined || (validAnchor(cut.anchor) && projectMoment(cut.anchor, range, durationB, true) === cut.time)));
}

function validCurrent(edit, range, durationB) {
  if (!validTimeline(edit, range, durationB) || !['landscape', 'portrait'].includes(edit.shape) ||
      typeof edit.silent !== 'boolean') return false;
  const usable = hasUsableOverlap(range);
  const { cuts, drafts } = edit;
  const fields = (values, count) => Array.isArray(values) && values.length === count &&
    values.every(value => typeof value === 'string' && (value === '' || Number.isFinite(Number(value))));
  return drafts && typeof drafts === 'object' && !Array.isArray(drafts) &&
    (drafts.range === undefined || (usable && fields(drafts.range, 2))) &&
    (drafts.slow === undefined || (usable && fields(drafts.slow, 3) && ['0.25', '0.5', '0.75'].includes(drafts.slow[2]))) &&
    (drafts.cut === undefined || (usable && Number.isInteger(drafts.index) && cuts[drafts.index] &&
      fields(drafts.cut, 2) && ['0', '1'].includes(drafts.cut[1])));
}

const validAlignment = alignment => alignment && Number.isFinite(alignment.offset) && typeof alignment.manual === 'boolean';
const validatedStack = (stack = [], valid) => Array.isArray(stack) && stack.every(valid) ? stack : null;

const cutTableVersion = 1;

function createTimelinePacker() {
  const table = [];
  const indices = new Map();
  const steps = [];
  let serialized;
  return stack => {
    // The editor replaces snapshot content, but pushes and pops on the same
    // stack. Compare each snapshot in the prefix, even when the array is reused.
    let prefixLength = 0;
    const sharedLength = Math.min(stack.length, steps.length);
    while (prefixLength < sharedLength && steps[prefixLength].snapshot === stack[prefixLength]) prefixLength++;
    if (prefixLength === stack.length && prefixLength === steps.length) return serialized;

    steps.length = prefixLength;
    const last = steps.at(-1);
    const tableSize = last?.tableSize ?? 0;
    for (let i = tableSize; i < table.length; i++) indices.delete(table[i]);
    table.length = tableSize;
    let saved = last?.saved ?? 0;

    // Realignment can recreate equivalent cuts with new object identities.
    // Share by saved value, including both anchor coordinates.
    const seen = new WeakMap();
    function cutIndex(cut) {
      let ref = seen.get(cut);
      if (!ref) {
        const value = JSON.stringify(cut);
        ref = indices.get(value);
        if (!ref) {
          const index = table.length;
          ref = { index, saved: value.length - String(index).length };
          indices.set(value, ref);
          table.push(value);
          saved -= value.length + 1; // Table entry plus its separator.
        }
        seen.set(cut, ref);
      }
      saved += ref.saved;
      return ref.index;
    }
    for (let i = prefixLength; i < stack.length; i++) {
      const snapshot = stack[i];
      const json = JSON.stringify({ ...snapshot, cuts: snapshot.cuts.map(cutIndex) });
      steps.push({ snapshot, json, saved, tableSize: table.length });
    }

    // The wrapper adds six characters after accounting for the last table entry's
    // missing separator. A number in the first slot cannot be a legacy snapshot.
    serialized = undefined;
    if (saved > 6) {
      serialized = `[${cutTableVersion},[${table.join(',')}],[${steps.map(step => step.json).join(',')}]]`;
    } else if (stack.length) {
      serialized = JSON.stringify(stack);
    }
    return serialized;
  };
}

function restoreTimelineStack(stack, valid) {
  if (!Array.isArray(stack) || stack[0] !== cutTableVersion) return validatedStack(stack, valid);
  const [, table, steps] = stack;
  if (stack.length !== 3 || !Array.isArray(table) || !Array.isArray(steps)) return null;
  const restored = [];
  for (const step of steps) {
    if (!Array.isArray(step?.cuts)) return null;
    const cuts = [];
    for (const index of step.cuts) {
      if (!Number.isInteger(index) || index < 0 || index >= table.length) return null;
      // Reuse the parsed record. Each input index yields exactly one reference;
      // a damaged save cannot ask for arbitrarily large runs or deep expansion.
      cuts.push(table[index]);
    }
    const edit = { ...step, cuts };
    if (!valid(edit)) return null;
    restored.push(edit);
  }
  return restored;
}

function createEditSerializer() {
  const packHistory = createTimelinePacker();
  const packFuture = createTimelinePacker();
  return (edit, omitHistory = false) => {
    const { offset, manual, cuts, trim, slow, drafts, shape, silent, alignmentEdited, history, future, alignments } = edit;
    const current = { offset, manual, cuts, trim, slow, drafts, shape, silent };
    if (alignmentEdited) current.alignmentEdited = true;
    if (omitHistory) return JSON.stringify({ ...current, historyOmitted: true });

    const savedHistory = packHistory(history);
    const savedFuture = packFuture(future);
    let json = JSON.stringify(current).slice(0, -1);
    if (savedHistory) json += `,"history":${savedHistory}`;
    if (savedFuture) json += `,"future":${savedFuture}`;
    if (alignments.length) json += `,"alignments":${JSON.stringify(alignments)}`;
    return json + '}';
  };
}

// Keep discovery and reopening on the same ordered identity. Demo identities
// are known URLs; local identities never include a blob URL or media data.
const clipIdentity = ({ file, url }, duration) => [file ? [file.name, file.size, file.lastModified] : url, duration];

function savedPairs(demoClips) {
  const pairs = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const clips = JSON.parse(key.slice(prefix.length));
      if (!Array.isArray(clips) || clips.length !== 2 || prefix + JSON.stringify(clips) !== key) continue;
      const named = clips.map(clip => {
        if (!Array.isArray(clip) || clip.length !== 2 || !Number.isFinite(clip[1]) || clip[1] <= 0) return null;
        const [source] = clip;
        const demo = demoClips.find(item => item.url === source);
        if (demo) return { identity: JSON.stringify(clip), name: demo.name, demo };
        if (Array.isArray(source) && source.length === 3 && typeof source[0] === 'string' &&
            Number.isFinite(source[1]) && Number.isFinite(source[2])) {
          return { identity: JSON.stringify(clip), name: source[0] };
        }
        return null;
      });
      if (named.every(Boolean)) pairs.push({ key, clips: named });
    } catch { /* A malformed key cannot identify an original clip. */ }
  }
  return pairs;
}

function bindRelink(guide, { demoClips, onChoose, onDemo, onExit, onRelinkError }) {
  const message = guide.querySelector('#relink-message');
  const list = guide.querySelector('#relink-pairs');
  const template = guide.querySelector('#relink-clip');
  let candidates;
  let loaded;
  const cards = new Map();

  function close() {
    candidates = [];
    cards.clear();
    const hadFocus = guide.contains(document.activeElement);
    guide.hidden = true;
    if (hadFocus) onExit();
  }
  guide.querySelector('#hide-relink').addEventListener('click', close);

  return {
    close,
    update: function render(selected, prune = false, retryClips = null) {
      loaded = selected;
      // Keep the reopening choices tied to the interrupted session. A new save
      // created while trying another pair must not displace the original hints.
      candidates ??= savedPairs(demoClips);
      if (prune) {
        try { candidates = candidates.filter(({ key }) => localStorage.getItem(key) !== null); }
        catch { return; } // Keep pending picker actions usable until storage returns.
      }
      if (!candidates.length) { close(); return; }
      const pairs = candidates.map(({ clips }) => {
        const matches = clips.map((clip, index) => clip.identity === selected[index]);
        const reversed = !matches.some(Boolean) && clips.every((clip, index) => clip.identity === selected[1 - index]);
        // A correctly placed clip needs only one replacement. A reversed
        // pair is useful when neither angle matches any save in place.
        return { clips, matches, reversed, score: reversed ? 1 : 2 * matches.filter(Boolean).length };
      });
      const best = pairs.reduce((max, pair) => Math.max(max, pair.score), 0);
      const shown = pairs.filter(pair => pair.score === best || pair.clips === retryClips);
      const text = shown.some(pair => pair.reversed) ? 'These clips are in the opposite angle order. Choose each original for the angle shown.'
        : selected.every(Boolean) ? 'These clips don’t match a saved edit. Replace a clip to resume, or keep editing with these clips.'
          : best > 0 ? 'One original clip matches. Choose the remaining clip for the angle shown.'
            : 'Choose the original clips for a saved edit in the angle order shown.';
      if (message.textContent !== text) message.textContent = text;

      const hadFocus = list.contains(document.activeElement);
      cards.clear();
      list.replaceChildren();
      shown.forEach(({ clips, matches }, pairIndex) => {
        function removed(live) {
          const keys = new Set(live.map(pair => pair.key));
          candidates = candidates.filter(pair => keys.has(pair.key));
          render(loaded);
          if (guide.hidden) onRelinkError('That saved edit was removed. Choose clips to start a new edit.');
          else message.textContent = 'That saved edit was removed. Choose another saved edit below.';
          return false;
        }
        const pair = document.createElement('li');
        pair.className = 'relink-pair';
        const rows = document.createElement('ol');
        cards.set(clips, { pair, rows });
        rows.className = 'relink-clips';
        const demoOnly = clips.every(clip => clip.demo);
        clips.forEach(({ name, demo }, index) => {
          const row = template.content.firstElementChild.cloneNode(true);
          const filename = row.querySelector('bdi');
          const match = row.querySelector('.relink-match');
          const button = row.querySelector('button');
          const angle = `Angle ${index + 1}`;
          row.querySelector('strong').textContent = angle;
          filename.textContent = name;
          filename.id = `relink-name-${pairIndex}-${index}`;
          match.hidden = !selected[index];
          match.textContent = matches[index] ? 'Matched' : 'Doesn’t match';
          row.toggleAttribute('data-mismatch', !!selected[index] && !matches[index]);
          if (!matches[index] && !demoOnly) {
            const action = selected[index] ? 'Replace' : demo ? 'Load' : 'Choose';
            button.hidden = false;
            button.textContent = `${action} ${angle}`;
            button.setAttribute('aria-describedby', filename.id);
            button.addEventListener('click', () => {
              const acceptClip = ([clip]) => {
                // Both the other angle and the saved edits can change while the
                // picker is open. Check the pair we'd actually restore.
                const result = [...loaded];
                result[index] = JSON.stringify(clipIdentity(clip, clip.video.duration));
                const other = 1 - index;
                const exact = result[index] === clips[index].identity;
                let bothConflict = false;
                let live;
                try {
                  live = savedPairs(demoClips);
                } catch { /* Keep the known cards when storage is unavailable. */ }
                const unavailable = !live;
                if (live) {
                  const intended = live.find(p => p.clips.every((item, i) => item.identity === clips[i].identity));
                  if (!intended) return removed(live);
                  const target = live.find(p => p.clips.every((item, i) => item.identity === result[i]));
                  if ((!target || target === intended) && (exact || live.length === 1)) return true;
                  bothConflict = exact && live.some(p => p.clips[index].identity === loaded[index] &&
                    p.clips[other].identity === clips[other].identity);
                }
                // The other decoder may have finished and rebuilt the list
                // while the picker was open. Focus the current card by identity.
                if (!cards.has(clips) && candidates.some(candidate => candidate.clips === clips)) {
                  // Use the in-memory list: storage may have just become unavailable.
                  render(loaded, false, clips);
                }
                const card = cards.get(clips);
                if (!card) {
                  onRelinkError(unavailable ? 'Cannot check saved edits. Allow browser storage and try again.'
                    : 'Could not reopen that saved edit. Your clips were kept.');
                  return false;
                }
                message.textContent = unavailable ? 'Cannot check saved edits. Your clips were kept. Allow browser storage and try again.'
                  : bothConflict ? 'Both replacements would open other edits. Open Replay Cut in a new tab and choose these two originals there.' : exact
                  ? `Choose ${clips[other].name} for Angle ${other + 1} first to avoid opening another edit.`
                  : `That file doesn’t match ${angle} of this edit. Choose ${name} to resume.`;
                list.prepend(card.pair);
                const retry = card.rows.children[exact && !unavailable ? other : index].querySelector('button:not([hidden])') ??
                  card.pair.querySelector('button:not([hidden])') ?? guide.querySelector('#hide-relink');
                retry.focus({ preventScroll: true });
                retry.scrollIntoView({ block: 'center', behavior: 'instant' });
                return false;
              };
              if (demo) onDemo([{ ...demo, index, acceptClip }]);
              else onChoose(index, acceptClip);
            });
          }
          rows.append(row);
        });
        pair.append(rows);
        if (demoOnly) {
          const reload = document.createElement('button');
          reload.type = 'button';
          reload.textContent = 'Reload demo';
          // Either decoder can finish last. Validate both staged originals after confirmation.
          const acceptClip = staged => {
            let live;
            try { live = savedPairs(demoClips); } catch {
              onRelinkError('Cannot check saved edits. Allow browser storage and try again.');
              return false;
            }
            if (!live.some(pair => pair.clips.every((item, i) => item.identity === clips[i].identity))) return removed(live);
            if (staged.every(clip => JSON.stringify(clipIdentity(clip, clip.video.duration)) === clips[clip.index].identity)) return true;
            onRelinkError('These demo clips no longer match the saved edit.');
            return false;
          };
          reload.addEventListener('click', () => onDemo(clips.map(({ demo }, index) => ({ ...demo, index, acceptClip }))));
          pair.append(reload);
        }
        list.append(pair);
      });
      guide.hidden = false;
      const next = list.querySelector('button:not([hidden])') ?? guide.querySelector('#hide-relink');
      // The ordinary setup pickers disappear when both clips load. Keep a
      // likely retry visible even if focus just moved to the player.
      if (!prune && best > 0 && selected.every(Boolean)) {
        next.focus({ preventScroll: true });
        guide.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        next.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      } else if (hadFocus) next.focus({ preventScroll: true });
    },
  };
}

export function bindRecovery(panel, guide, actions) {
  const message = panel.querySelector('#save-state');
  const retry = panel.querySelector('#retry-save');
  const forget = panel.querySelector('#forget-edit');
  const relink = bindRelink(guide, actions);
  let key, previous, lastEdit;
  let historySaved = false;
  let savedWithHistory = false;
  let currentEdit;
  let retryPending = false;
  const removed = 'Saved edit removed. Your next edit will save again.';
  let serialize = createEditSerializer();
  let selected = [null, null];
  function renderStatus(text, removable = false, retryable = false) {
    panel.hidden = !text;
    message.textContent = text;
    forget.hidden = !removable;
    retry.hidden = !retryable;
  }
  function show(text, removable = false, retryable = false) {
    retryPending = retryable;
    renderStatus(text, removable, retryable);
  }
  function unavailable(retryable = false) {
    historySaved = false;
    show('Autosave unavailable. Keep this tab open or download your MP4.', false, retryable);
  }
  function unchanged() {
    if (localStorage.getItem(key) === previous) return true;
    historySaved = false;
    // Suspend a pending retry while a different tab owns the stored bytes.
    renderStatus('Another tab changed this save. Autosave paused here.');
    return false;
  }
  function recheckSave() {
    // Compare raw storage in unchanged(), then compare normalized edits. A
    // legacy save can pack differently when reserialized without any changes.
    if (!unchanged()) return;
    if (!historySaved && savedWithHistory && currentEdit === lastEdit) {
      historySaved = true;
      show('Edit saved in this browser. Reopen the same clips to resume.', true);
    } else if (previous === null && currentEdit === lastEdit) {
      show(currentEdit ? removed : '');
    } else if (currentEdit && retry.hidden && (retryPending || currentEdit !== lastEdit)) {
      // An edit made while another tab owned the save never reached a write
      // attempt. Offer it only after exact restoration, without writing here.
      show('The conflict is resolved. Retry to save your current edit and history.', !!previous, true);
    }
  }
  function writeFullEdit(next) {
    localStorage.setItem(key, next);
    previous = lastEdit = next;
    historySaved = savedWithHistory = true;
    show('Edit saved in this browser. Reopen the same clips to resume.', true);
  }
  retry.addEventListener('click', () => {
    if (retry.hidden || !key || !currentEdit) return;
    // A quota fallback can leave the full history only in this tab. Retry the
    // exact latest snapshot without adding an edit or replacing another tab's save.
    try {
      if (unchanged()) writeFullEdit(currentEdit);
    } catch {
      if (previous && currentEdit === lastEdit && !savedWithHistory) {
        show('Edit saved, but history still could not be saved. Free browser storage and retry.', true, true);
      } else unavailable(true);
    } finally { actions.onSaveChange?.(); }
  });
  forget.addEventListener('click', () => {
    if (!window.confirm('Remove this saved edit from this browser? Your open edit stays here. New changes will save again.')) return;
    try {
      if (!unchanged()) return;
      localStorage.removeItem(key);
      previous = null;
      historySaved = savedWithHistory = false;
      show(removed);
    } catch { unavailable(); } finally { actions.onSaveChange?.(); }
  });
  window.addEventListener('storage', event => {
    if (key && (event.key === key || event.key === null)) {
      try { recheckSave(); } catch { unavailable(); }
      actions.onSaveChange?.();
    }
    if (!guide.hidden && event.newValue === null && (event.key === null || event.key.startsWith(prefix))) updateRelink(true);
  });
  function updateRelink(prune) {
    try { relink.update(selected, prune); } catch { relink.close(); unavailable(); }
  }
  updateRelink();

  return {
    get historySaved() { return historySaved; },
    relink(sources, durations) {
      selected = sources.map((source, index) => source?.ready ? JSON.stringify(clipIdentity(source, durations[index])) : null);
      updateRelink();
    },
    open(sources, durations) {
      historySaved = savedWithHistory = false;
      currentEdit = null;
      const nextKey = prefix + JSON.stringify(sources.map((source, index) => clipIdentity(source, durations[index])));
      // Replacing the currently open pair is an explicit start-over, not a reopen.
      if (nextKey === key) {
        try {
          if (!unchanged()) return;
          localStorage.removeItem(key);
          previous = lastEdit = null;
          serialize = createEditSerializer();
          show('');
        } catch { unavailable(); }
        return;
      }
      key = nextKey;
      lastEdit = null;
      previous = null;
      serialize = createEditSerializer();
      show('');
      try {
        previous = localStorage.getItem(key);
        if (previous === null) return;
      } catch { unavailable(); return; }
      relink.close();
      try {
        const edit = JSON.parse(previous);
        if (validAlignment(edit)) {
          const range = sharedRange(...durations, edit.offset);
          if (validCurrent(edit, range, durations[1])) {
            const history = restoreTimelineStack(edit.history, step => step?.offset === undefined && validTimeline(step, range, durations[1]));
            const future = restoreTimelineStack(edit.future, step => {
              if (!Number.isFinite(step?.offset)) return false;
              const source = sharedRange(...durations, step.offset);
              return hasUsableOverlap(source) && validTimeline(step, source, durations[1]);
            });
            const alignments = validatedStack(edit.alignments, validAlignment);
            const restored = Object.assign(edit, {
              history: history ?? [], future: future ?? [], alignments: alignments ?? [],
              alignmentEdited: edit.alignmentEdited === true || edit.historyOmitted === true,
            });
            currentEdit = lastEdit = serialize(restored);
            historySaved = savedWithHistory = !edit.historyOmitted;
            const note = !history || !future || !alignments ? ' Some history could not be restored.'
              : edit.historyOmitted === true ? ' Edit history was not saved.' : '';
            show(`Edit restored from this browser. Check your cuts before exporting.${note}`, true);
            return restored;
          }
        }
      } catch { /* An incomplete save must never prevent loading the clips. */ }
      show('Could not restore this edit. New edits will replace the damaged save.', true);
    },
    save(edit) {
      if (!key) return;
      const next = currentEdit = edit && serialize(edit);
      try {
        if (next === lastEdit) {
          // Discarding a failed draft may return to a clean or intentionally
          // forgotten edit. Neither has a pending write to retry.
          if (retryPending && previous === null) {
            retryPending = false;
            if (unchanged()) show(next ? removed : '');
          }
          // A failed Redo followed by Undo can return to the durable edit.
          if (next && !historySaved && savedWithHistory) recheckSave();
          return;
        }
        if (!unchanged()) return;
        if (next) return writeFullEdit(next);
        localStorage.removeItem(key);
        serialize = createEditSerializer();
        previous = lastEdit = null;
        historySaved = savedWithHistory = false;
        show('');
      } catch (error) {
        if (error.name === 'QuotaExceededError' && edit && (edit.history.length || edit.future.length || edit.alignments.length)) {
          try {
            if (!unchanged()) return;
            const current = serialize(edit, true);
            localStorage.setItem(key, current);
            previous = current;
            lastEdit = next;
            historySaved = savedWithHistory = false;
            show('Edit saved in this browser, but history could not be saved for reopening.', true, true);
            return;
          } catch { /* Keep the last successful save if the current edit cannot fit either. */ }
        }
        unavailable(!!next);
      }
    },
  };
}
