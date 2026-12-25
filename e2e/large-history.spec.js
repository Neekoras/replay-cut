import { expect, test } from '@playwright/test';
import { build } from 'vite';

const prefix = 'replay-cut:edit:1:';
let moduleSource;

test.beforeAll(async () => {
  // Use the actual recovery entry point to seed hundreds of edits without
  // hundreds of UI clicks. Reopening and history actions still use the app.
  const result = await build({ configFile: false, logLevel: 'error', build: {
    write: false, lib: { entry: 'src/recovery.js', formats: ['es'] },
  } });
  moduleSource = [result].flat().flatMap(bundle => bundle.output).find(file => file.isEntry).code;
});

test.beforeEach(async ({ page }) => {
  await page.route('**/large-history-test.js', route => route.fulfill({
    contentType: 'text/javascript', body: moduleSource,
  }));
  await page.goto('/');
});

test('450 projected switches retain Undo, blocked Redo, and exact source anchors after reload', async ({ page }) => {
  test.setTimeout(60000);
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });

  const seed = await page.evaluate(async prefix => {
    const { bindRecovery, projectTimeline } = await import('/large-history-test.js');
    const durations = ['#video-a', '#video-b'].map(selector => document.querySelector(selector).duration);
    const sources = ['/demo/camera-a.mp4', '/demo/camera-b.mp4'].map(url => ({ url }));
    const range = offset => ({ start: Math.max(0, offset), end: Math.min(durations[0], durations[1] + offset) });
    const [original, captured, current] = [0, 0.05, -0.2].map(range);
    const cuts = Array.from({ length: 450 }, (_, i) => ({
      time: i === 449 ? original.end - 0.01 : 0.25 + i / 30,
      angle: (i + 1) % 2,
    }));
    const steps = Array.from({ length: 451 }, (_, i) => projectTimeline({
      cuts: cuts.slice(0, i), trim: { start: 0.137, end: 16.1 }, slow: { start: 0.319, end: 3.218, rate: 0.5 },
    }, original, captured, durations[1]));
    const projected = steps.slice(0, 450).map(step => projectTimeline(step, captured, current, durations[1]));
    const edit = {
      ...projected[449], history: projected.slice(0, -1), future: [{ ...steps[450], offset: 0.05 }],
      offset: -0.2, manual: true, alignmentEdited: true, alignments: [{ offset: 0, manual: false }, { offset: 0.05, manual: true }],
      shape: 'portrait', silent: true, drafts: {},
    };
    const panel = document.querySelector('#recovery').cloneNode(true);
    const recovery = bindRecovery(panel, document.querySelector('#relink').cloneNode(true), { demoClips: [] });
    recovery.open(sources, durations);
    recovery.save(edit);
    const key = Object.keys(localStorage).find(key => key.startsWith(prefix));
    return { key, rawSize: JSON.stringify(edit).length, storedSize: localStorage.getItem(key).length,
      undo: projected[448], redo: steps[450], originalLast: cuts.at(-1).time };
  }, prefix);
  console.log(`450 switches: ${seed.rawSize} legacy characters, ${seed.storedSize} saved characters`);

  await page.reload();
  await page.getByRole('button', { name: 'Reload demo' }).click();
  await expect(page.locator('#save-state')).toHaveText('Edit restored from this browser. Check your cuts before exporting.');
  await expect(page.locator('#cut-count')).toHaveText('449 switches');
  await expect(page.locator('#redo')).toBeDisabled();

  const saved = () => page.evaluate(key => {
    const { cuts, trim, slow } = JSON.parse(localStorage.getItem(key));
    return { cuts, trim, slow };
  }, seed.key);
  await page.click('#undo');
  expect(await saved()).toEqual(seed.undo);
  await page.click('#redo');
  await expect(page.locator('#cut-count')).toHaveText('449 switches');
  await expect(page.locator('#redo')).toBeDisabled();
  await page.click('#undo-alignment');
  await expect(page.locator('#offset')).toHaveValue('0.050');
  await page.click('#redo');
  await expect(page.locator('#cut-count')).toHaveText('450 switches');
  expect(await saved()).toEqual(seed.redo);
  await page.click('#undo-alignment');
  await expect(page.locator('#offset')).toHaveValue('0.000');
  expect((await saved()).cuts.at(-1).time).toBe(seed.originalLast);
  await page.reload();
  await page.getByRole('button', { name: 'Reload demo' }).click();
  await expect(page.locator('#cut-count')).toHaveText('450 switches', { timeout: 15000 });
  await expect(page.locator('#undo')).toBeEnabled();
});

test('three saves retain all switches and frame adjustments in browser storage', async ({ page }) => {
  const run = write => page.evaluate(async ({ prefix, write }) => {
    const { bindRecovery, projectTimeline } = await import('/large-history-test.js');
    const checks = [];
    for (let pair = 0; pair < 3; pair++) {
      const sources = [1, 2].map(angle => ({ file: { name: `pair${pair}-angle${angle}.mp4`, size: 100, lastModified: 1 } }));
      const panel = document.querySelector('#recovery').cloneNode(true);
      const recovery = bindRecovery(panel, document.querySelector('#relink').cloneNode(true), { demoClips: [] });
      const restored = recovery.open(sources, [300, 300]);
      const cuts = Array.from({ length: 100 }, (_, i) => ({ time: 1 + i * 2.001 + (i > 30 ? 8 : 0), angle: (i + 1) % 2 }));
      // Move one cut a frame per edit without reaching its neighbors.
      const steps = Array.from({ length: 301 }, (_, i) => {
        const snapshot = cuts.slice(0, i);
        if (i > 100) snapshot[30] = { ...snapshot[30], time: snapshot[30].time + (i - 100) / 30 };
        return projectTimeline({ cuts: snapshot, trim: { start: 0, end: null }, slow: null },
          { start: 0, end: 300 }, { start: 0.017, end: 300 }, 300);
      });
      const edit = { ...steps.pop(), history: steps, future: [], alignments: [{ offset: 0, manual: false }],
        offset: 0.017, manual: true, alignmentEdited: true, shape: 'landscape', silent: false, drafts: {} };
      if (write) {
        recovery.save(edit);
        const key = Object.keys(localStorage).find(key => key.startsWith(prefix) && key.includes(`pair${pair}-angle1`));
        checks.push({ raw: JSON.stringify(edit).length, stored: localStorage.getItem(key).length });
      } else {
        checks.push({ history: restored?.history.length, cuts: restored?.cuts.length,
          exact: JSON.stringify(restored?.history) === JSON.stringify(steps) });
      }
    }
    return checks;
  }, { prefix, write });
  const sizes = await run(true);
  console.log('100 switches + 200 adjustments per pair:', JSON.stringify(sizes));
  await page.reload();
  expect(await run(false)).toEqual(Array.from({ length: 3 }, () => ({ history: 300, cuts: 100, exact: true })));
});

test('legacy timelines reopen, damaged compact Undo stays isolated, and quota fallback reopens the edit', async ({ page }) => {
  const sources = [{ url: 'legacy-a' }, { url: 'legacy-b' }];
  const durations = [30, 30];
  const key = prefix + JSON.stringify(sources.map(({ url }, index) => [url, durations[index]]));
  const cuts = [{ time: 0.1 - 0.03, angle: 1, anchor: { origin: 0, time: 0.1 } }];
  const step = { cuts, trim: { start: 0, end: null }, slow: null };
  const legacy = {
    ...step, offset: 0.03, manual: true, shape: 'portrait', silent: true, drafts: { range: ['0.5', ''] },
    history: [step, { ...step, trim: { start: 0.5, end: 2 } }],
    future: [{ ...step, offset: 0.03 }, { ...step, offset: 0.03, trim: { start: 0.5, end: 2 } }],
    alignments: [{ offset: 0, manual: false }], alignmentEdited: true,
  };
  await page.evaluate(({ key, legacy }) => localStorage.setItem(key, JSON.stringify(legacy)), { key, legacy });
  await page.reload();

  const open = action => page.evaluate(async ({ action, key, sources, durations }) => {
    const { bindRecovery } = await import('/large-history-test.js');
    const panel = document.querySelector('#recovery').cloneNode(true);
    const recovery = bindRecovery(panel, document.querySelector('#relink').cloneNode(true), { demoClips: [] });
    const edit = recovery.open(sources, durations);
    const restoredMessage = panel.querySelector('#save-state').textContent;
    const sameSave = localStorage.getItem(key);
    recovery.save(edit);
    const untouched = localStorage.getItem(key) === sameSave;
    if (action === 'damage') {
      const snapshot = { ...edit, silent: false };
      recovery.save(snapshot);
      const encoded = JSON.parse(localStorage.getItem(key));
      encoded.history[2][0].cuts[0] = Number.MAX_SAFE_INTEGER;
      localStorage.setItem(key, JSON.stringify(encoded));
    }
    if (action === 'quota') {
      // Deterministically make the full write fail, then use real storage for
      // the current-only retry. Redo is the only remaining timeline stack.
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (storageKey, value) {
        if (storageKey === key && JSON.parse(value).future) throw new DOMException('Storage full', 'QuotaExceededError');
        return setItem.call(this, storageKey, value);
      };
      recovery.save({ ...edit, shape: 'landscape' });
    }
    return { edit, untouched, restoredMessage, message: panel.querySelector('#save-state').textContent };
  }, { action, key, sources, durations });

  expect(await open('damage')).toMatchObject({ edit: legacy, untouched: true });
  await page.reload();
  const damaged = await open('quota');
  expect(damaged.edit).toEqual({ ...legacy, history: [], silent: false });
  expect(damaged.untouched).toBe(true);
  expect(damaged.restoredMessage).toContain('Some history could not be restored');
  expect(damaged.message).toContain('history could not be saved');
  await page.reload();
  const fallback = await open();
  expect(fallback.edit).toEqual({ ...legacy, history: [], future: [], alignments: [],
    historyOmitted: true, silent: false, shape: 'landscape' });
  expect(fallback.message).toContain('history was not saved');
});
