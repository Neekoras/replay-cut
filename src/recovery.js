import { REPLAY_FRAME_RATE } from './cuts.js';
import { sharedRange } from './sync.js';

const prefix = 'replay-cut:edit:1:';

function valid(edit, durations) {
  if (!edit || !Number.isFinite(edit.offset) || typeof edit.manual !== 'boolean' ||
      !['landscape', 'portrait'].includes(edit.shape) || typeof edit.silent !== 'boolean') return false;
  const { start, end } = sharedRange(...durations, edit.offset);
  const length = end - start;
  const span = (left, right) => Number.isFinite(left) && Number.isFinite(right) && left >= 0 &&
    right <= length && right - left >= 1 / REPLAY_FRAME_RATE - 1e-9;
  const { cuts, trim, slow, drafts } = edit;
  if (length < 0.05 - 1e-9 || !trim || !span(trim.start, trim.end === null ? length : trim.end)) return false;
  if (slow !== null && (!slow || !span(slow.start, slow.end) || ![0.25, 0.5, 0.75].includes(slow.rate))) return false;
  if (!Array.isArray(cuts) || !cuts.every((cut, i) => cut && Number.isFinite(cut.time) &&
      cut.time >= 0 && cut.time < length && (!i || cut.time > cuts[i - 1].time) && cut.angle === (i + 1) % 2)) return false;
  const fields = (values, count) => Array.isArray(values) && values.length === count &&
    values.every(value => typeof value === 'string' && (value === '' || Number.isFinite(Number(value))));
  return drafts && (drafts.range === undefined || fields(drafts.range, 2)) &&
    (drafts.slow === undefined || (fields(drafts.slow, 3) && ['0.25', '0.5', '0.75'].includes(drafts.slow[2]))) &&
    (drafts.cut === undefined || (Number.isInteger(drafts.index) && cuts[drafts.index] &&
      fields(drafts.cut, 2) && ['0', '1'].includes(drafts.cut[1])));
}

export function bindRecovery(panel) {
  const message = panel.querySelector('span');
  const forget = panel.querySelector('button');
  let key, previous, lastEdit;
  function show(text, removable = false) {
    panel.hidden = !text;
    message.textContent = text;
    forget.hidden = !removable;
  }
  function unavailable() {
    show('Autosave unavailable. Keep this tab open or download your MP4.');
  }
  function unchanged() {
    if (localStorage.getItem(key) === previous) return true;
    show('Another tab changed this save. Autosave paused here.');
    return false;
  }
  forget.addEventListener('click', () => {
    if (!window.confirm('Remove this saved edit from this browser? Your open edit stays here. New changes will save again.')) return;
    try {
      if (!unchanged()) return;
      localStorage.removeItem(key);
      previous = null;
      show('Saved edit removed. Your next edit will save again.');
    } catch { unavailable(); }
  });
  window.addEventListener('storage', event => {
    if (key && (event.key === key || event.key === null)) {
      try { unchanged(); } catch { unavailable(); }
    }
  });
  try {
    if (Object.keys(localStorage).some(name => name.startsWith(prefix))) {
      show('To resume a saved edit, choose the same two clips in the same order or reload the demo.');
    }
  } catch { unavailable(); }

  return {
    open(sources, durations) {
      // Match the ordered pair, not just the display names. Never store media or blob URLs.
      const nextKey = prefix + JSON.stringify(sources.map(({ file, url }, i) => [
        file ? [file.name, file.size, file.lastModified] : url, durations[i],
      ]));
      // Replacing the currently open pair is an explicit start-over, not a reopen.
      if (nextKey === key) {
        try {
          if (!unchanged()) return;
          localStorage.removeItem(key);
          previous = lastEdit = null;
          show('');
        } catch { unavailable(); }
        return;
      }
      key = nextKey;
      lastEdit = null;
      previous = null;
      show('');
      try {
        previous = localStorage.getItem(key);
        if (previous === null) return;
      } catch { unavailable(); return; }
      try {
        const edit = JSON.parse(previous);
        if (valid(edit, durations)) {
          lastEdit = previous;
          show('Edit restored from this browser. Check your cuts before exporting.', true);
          return edit;
        }
      } catch { /* An incomplete save must never prevent loading the clips. */ }
      show('Could not restore this edit. New edits will replace the damaged save.', true);
    },
    save(edit) {
      const next = edit && JSON.stringify(edit);
      if (!key || next === lastEdit) return;
      try {
        if (!unchanged()) return;
        if (next) localStorage.setItem(key, next);
        else localStorage.removeItem(key);
        previous = lastEdit = next;
        show(next ? 'Edit saved in this browser. Reopen the same clips to resume.' : '', !!next);
      } catch { unavailable(); }
    },
  };
}
