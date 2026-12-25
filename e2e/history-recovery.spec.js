import { expect, test } from '@playwright/test';

const savePrefix = 'replay-cut:edit:1:';

async function loadPair(page, secondClip = 'b') {
  for (const angle of [1, 2]) {
    const clip = angle === 1 ? 'a' : secondClip;
    await page.getByLabel(`Choose clip for angle ${angle}`).setInputFiles(`public/demo/camera-${clip}.mp4`);
  }
}

async function start(page, secondClip) {
  await page.goto('/');
  await loadPair(page, secondClip);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
}

async function reopen(page, context, secondClip) {
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('/');
  await loadPair(reopened, secondClip);
  await expect(reopened.locator('#save-state')).toContainText('Edit restored', { timeout: 10000 });
  return reopened;
}

async function addCut(page, at = '1.5') {
  await page.click('#record');
  await page.fill('#timeline', at);
  await page.keyboard.press('2');
  await page.click('#record');
  await expect(page.locator('#cut-count')).toHaveText('1 switch');
}

async function setOffset(page, seconds) {
  await page.fill('#offset', seconds);
  await page.locator('#offset').press('Tab');
  await expect(page.locator('#offset')).toHaveValue(Number(seconds).toFixed(3));
}

async function applyRange(page) {
  await page.fill('#range-out', '3');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#range-duration')).toHaveText('0:03.000 selected');
}

test('restores both timeline stacks and independent drafts after reselecting the clips', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  const automaticOffset = await page.inputValue('#offset');
  await addCut(page);
  await applyRange(page);
  await page.click('#undo');
  await page.fill('#slow-start', '0.45');

  const reopened = await reopen(page, context);
  await expect(reopened.locator('#offset')).toHaveValue(automaticOffset);
  await expect(reopened.locator('#cut-list')).toContainText('0:01.5');
  await expect(reopened.locator('#undo')).toBeEnabled();
  await expect(reopened.locator('#redo')).toBeEnabled();
  await reopened.click('#undo');
  await expect(reopened.locator('#cut-count')).toHaveText('0 switches');
  await reopened.click('#redo');
  await expect(reopened.locator('#cut-list')).toContainText('0:01.5');
  await reopened.click('#redo');
  await expect(reopened.locator('#range-duration')).toHaveText('0:03.000 selected');
  await expect(reopened.locator('#slow-start')).toHaveValue('0.45');
  await expect(reopened.locator('#redo')).toBeDisabled();

  const again = await reopen(reopened, context);
  await expect(again.locator('#range-duration')).toHaveText('0:03.000 selected');
  await again.click('#undo');
  await expect(again.locator('#range-duration')).not.toHaveText('0:03.000 selected');
  await expect(again.locator('#slow-start')).toHaveValue('0.45');
});

test('pristine auto-sync does not save, but Redo alone survives reload', async ({ page }) => {
  await start(page);
  const keys = () => page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix)), savePrefix);
  expect(await keys()).toHaveLength(0);
  await addCut(page);
  await page.click('#undo');
  await expect(page.locator('#cut-count')).toHaveText('0 switches');
  await expect(page.locator('#redo')).toBeEnabled();
  await page.reload();
  await loadPair(page);
  await expect(page.locator('#save-state')).toContainText('Edit restored');
  await expect(page.locator('#undo')).toBeDisabled();
  await page.click('#redo');
  await expect(page.locator('#cut-list')).toContainText('0:01.5');
});

test('blocked Redo survives reopening and returns when previous offsets restore its source moment', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  const automaticOffset = await page.inputValue('#offset');
  await setOffset(page, '0.5');
  await addCut(page);
  await page.click('#undo');
  await setOffset(page, '3');
  await expect(page.locator('#redo')).toBeDisabled();

  const reopened = await reopen(page, context);
  await expect(reopened.locator('#offset')).toHaveValue('3.000');
  await expect(reopened.locator('#redo')).toBeDisabled();
  const disjointOffset = '100000000000000000000';
  await setOffset(reopened, disjointOffset);
  await expect(reopened.locator('#timeline')).toBeDisabled();

  const noOverlap = await reopen(reopened, context);
  await expect(noOverlap.locator('#offset')).toHaveValue(`${disjointOffset}.000`);
  await noOverlap.click('#undo-alignment');
  await expect(noOverlap.locator('#offset')).toHaveValue('3.000');
  await expect(noOverlap.locator('#redo')).toBeDisabled();
  await noOverlap.click('#undo-alignment');
  await expect(noOverlap.locator('#offset')).toHaveValue('0.500');
  await expect(noOverlap.locator('#redo')).toBeEnabled();
  await noOverlap.click('#redo');
  await expect(noOverlap.locator('#cut-list')).toContainText('0:01.5');
  await noOverlap.click('#undo');
  await noOverlap.click('#undo-alignment');
  await expect(noOverlap.locator('#offset')).toHaveValue(automaticOffset);
  await expect(noOverlap.locator('#status')).toContainText('Previous alignment restored.');
});

test('alignment cannot shorten a one-frame trim below the recovery minimum, even in Undo', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  await setOffset(page, '0');
  await addCut(page);
  await page.fill('#range-in', '1');
  await page.fill('#range-out', '1.0333333326333333');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#range-duration')).toHaveText('0:00.033 selected');
  for (const reset of [false, true]) {
    if (reset) await page.click('#reset-range');
    await page.fill('#offset', '1.0000000008');
    await page.locator('#offset').press('Tab');
    await expect(page.locator('#status')).toContainText('outside shared playback');
    await expect(page.locator('#offset')).toHaveValue('0.000');
  }
  await setOffset(page, '0.5');
  const resumed = await reopen(page, context);
  await resumed.click('#undo');
  await expect(resumed.locator('#range-duration')).toHaveText('0:00.033 selected');
  await expect(resumed.locator('#cut-list')).toContainText('0:01.0');
});

test('replacing a rematched pair protects the manual offset in alignment history', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  await setOffset(page, '0.25');
  await page.click('#sync');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  const prompts = [];
  page.once('dialog', async dialog => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  await page.getByLabel('Choose clip for angle 2').setInputFiles('public/demo/camera-b.mp4');
  await expect.poll(() => prompts[0]).toContain('alignment will be cleared');
  const resumed = await reopen(page, context);
  await resumed.click('#undo-alignment');
  await expect(resumed.locator('#offset')).toHaveValue('0.250');
});

test('a blocked one-frame Redo keeps its original precision and the preceding usable step', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  await setOffset(page, '0');
  for (const [start, end] of [['4', '6'], ['0', '0.03333333233333333']]) {
    await page.fill('#range-in', start);
    await page.fill('#range-out', end);
    await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  }
  await expect(page.locator('#range-duration')).toHaveText('0:00.033 selected');
  await page.click('#undo');
  await page.click('#undo');
  await setOffset(page, '3');
  const resumed = await reopen(page, context);
  await expect(resumed.locator('#redo')).toBeEnabled();
  await resumed.click('#redo');
  await expect(resumed.locator('#range-in')).toHaveValue('1.000');
  await expect(resumed.locator('#range-out')).toHaveValue('3.000');
  await expect(resumed.locator('#redo')).toBeDisabled();
  await resumed.click('#undo-alignment');
  await resumed.click('#redo');
  await expect(resumed.locator('#range-duration')).toHaveText('0:00.033 selected');
});

test('widening the overlap preserves a minimum-length trim and its Redo', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  await setOffset(page, '3');
  await page.fill('#range-out', '0.03333333233333333');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#range-duration')).toHaveText('0:00.033 selected');
  await page.click('#undo');
  await setOffset(page, '0');
  const resumed = await reopen(page, context);
  await expect(resumed.locator('#redo')).toBeEnabled();
  await resumed.click('#redo');
  const again = await reopen(resumed, context);
  await expect(again.locator('#range-in')).toHaveValue('3.000');
  await expect(again.locator('#range-duration')).toHaveText('0:00.033 selected');
});

test('widening at a shared Out point preserves the final frame in Redo and Undo', async ({ page, context }) => {
  test.setTimeout(90000);
  await start(page);
  await setOffset(page, '0.02');
  await expect(page.locator('#range-out')).toHaveValue('18.980');
  await page.fill('#range-in', '18.946666667666666');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#range-duration')).toHaveText('0:00.033 selected');
  await page.click('#undo');
  await setOffset(page, '0.01');
  const resumed = await reopen(page, context);
  await expect(resumed.locator('#redo')).toBeEnabled();
  await resumed.click('#redo');
  await expect(resumed.locator('#range-out')).toHaveValue('18.990');
  await resumed.click('#reset-range');
  await setOffset(resumed, '0');
  const again = await reopen(resumed, context);
  await again.click('#undo');
  await expect(again.locator('#range-duration')).toHaveText('0:00.033 selected');
  await expect(again.locator('#range-out')).toHaveValue('19.000');
});

test('repeated alignments preserve a shared Out point in the current edit and Undo after reopening', async ({ page, context }) => {
  test.setTimeout(90000);
  await start(page, 'a');
  await setOffset(page, '-1');
  await expect(page.locator('#range-out')).toHaveValue('18.000');
  await page.fill('#range-in', '3');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await addCut(page, '4');
  await setOffset(page, '0.01');
  await setOffset(page, '1.18');

  const resumed = await reopen(page, context, 'a');
  await resumed.click('#undo-alignment');
  await expect(resumed.locator('#offset')).toHaveValue('0.010');
  await resumed.click('#undo-alignment');
  await expect(resumed.locator('#offset')).toHaveValue('-1.000');
  await expect(resumed.locator('#range-in')).toHaveValue('3.000');
  await expect(resumed.locator('#range-out')).toHaveValue('18.000');
  await expect(resumed.locator('#cut-list')).toContainText('0:04.0');
  await resumed.click('#undo');
  await expect(resumed.locator('#cut-count')).toHaveText('0 switches');
  await expect(resumed.locator('#range-out')).toHaveValue('18.000');
  await resumed.click('#redo');
  await expect(resumed.locator('#cut-list')).toContainText('0:04.0');
});

test('reopened decimal In can land on the overlap start but cannot be clipped', async ({ page, context }) => {
  test.setTimeout(90000);
  await start(page, 'a');
  await setOffset(page, '0.010');
  await page.fill('#range-in', '0.120');
  await page.fill('#range-out', '4');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  const resumed = await reopen(page, context, 'a');
  await setOffset(resumed, '0.130');
  await expect(resumed.locator('#range-in')).toHaveValue('0.000');
  await expect(resumed.locator('#range-out')).toHaveValue('3.880');
  await resumed.fill('#offset', '0.1300000008');
  await resumed.locator('#offset').press('Tab');
  await expect(resumed.locator('#status')).toContainText('outside shared playback');
  await resumed.click('#undo-alignment');
  await expect(resumed.locator('#offset')).toHaveValue('0.010');
  await expect(resumed.locator('#range-in')).toHaveValue('0.120');
});

test('a switch exactly at decimal Out stays blocked until the overlap extends past it', async ({ page, context }) => {
  test.setTimeout(90000);
  await start(page, 'a');
  await setOffset(page, '0.001');
  await addCut(page, '0.137');
  await page.click('#undo');
  // 19 - 18.862 rounds slightly above the source switch at 0.138.
  await setOffset(page, '-18.862');
  const resumed = await reopen(page, context, 'a');
  await expect(resumed.locator('#redo')).toBeDisabled();
  await setOffset(resumed, '-18.8619999996');
  await expect(resumed.locator('#redo')).toBeEnabled();
  await resumed.click('#redo');
  await expect(resumed.locator('#cut-count')).toHaveText('1 switch');
});

test('changing Out and slow motion speed preserves their untouched source start points', async ({ page, context }) => {
  test.setTimeout(90000);
  await start(page, 'a');
  await setOffset(page, '0.03');
  const apply = target => target.getByRole('button', { name: 'Apply range', exact: true }).click();
  const applySlow = target => target.getByRole('button', { name: 'Apply slow motion', exact: true }).click();
  await page.fill('#range-in', '0.1');
  await page.fill('#range-out', '3');
  await apply(page);
  await page.click('#use-range');
  await applySlow(page);
  await setOffset(page, '0.01');
  await page.fill('#range-out', '4');
  await apply(page);
  await page.selectOption('#slow-rate', '0.25');
  await applySlow(page);

  const resumed = await reopen(page, context, 'a');
  // This boundary contains 0.1 relative to 0.03, but would exclude its
  // rounded projection of 0.12 if that projection became the new anchor.
  await setOffset(resumed, '0.13');
  await expect(resumed.locator('#range-in')).toHaveValue('0.000');
  await expect(resumed.locator('#range-out')).toHaveValue('3.880');
  await expect(resumed.locator('#slow-summary')).toHaveText('0.25× · 0:00.000–0:02.900');

  await resumed.fill('#offset', '0.1300000008');
  await resumed.locator('#offset').press('Tab');
  await expect(resumed.locator('#status')).toContainText('outside shared playback');
  await expect(resumed.locator('#offset')).toHaveValue('0.130');
});

test('alignment rejects a clipped custom range but allows Redo just inside Out', async ({ page, context }) => {
  test.setTimeout(90000);
  async function loadSameClip(target) {
    await target.goto('/');
    for (const angle of [1, 2]) {
      await target.getByLabel(`Choose clip for angle ${angle}`).setInputFiles('public/demo/camera-a.mp4');
    }
  }
  await loadSameClip(page);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await setOffset(page, '0');
  await page.fill('#range-in', '18');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.fill('#offset', '-0.0000000008');
  await page.locator('#offset').press('Tab');
  await expect(page.locator('#status')).toContainText('outside shared playback');
  await page.click('#undo');
  await setOffset(page, '0.0000000008');
  await addCut(page);
  await page.click('#cut-list button');
  await page.fill('#cut-time', '18.999');
  await page.getByRole('button', { name: 'Save cut', exact: true }).click();
  await page.click('#undo');
  await setOffset(page, '-0.0009999995');
  await expect(page.locator('#redo')).toBeDisabled();
  await setOffset(page, '-0.0009999988');
  await page.close();
  const resumed = await context.newPage();
  await loadSameClip(resumed);
  await expect(resumed.locator('#save-state')).toContainText('Edit restored');
  await expect(resumed.locator('#redo')).toBeEnabled();
  await resumed.click('#redo');
  await resumed.click('#cut-list button');
  await expect(resumed.locator('#cut-time')).toHaveValue('18.999');
});

test('quota fallback for a Redo-only save survives a playback refresh', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  await addCut(page);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (JSON.parse(value).future) throw new DOMException('Storage full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  });
  await page.click('#undo');
  const resumed = await reopen(page, context);
  await resumed.click('#play');
  await expect(resumed.locator('#save-state')).toContainText('history was not saved');
  const again = await reopen(resumed, context);
  await expect(again.locator('#save-state')).toContainText('history was not saved');
});

test('a quota failure saves the current edit and reports that history will not reopen', async ({ page, context }) => {
  await page.addInitScript(prefix => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith(prefix)) {
        const edit = JSON.parse(value);
        if (window.rejectAllRecoveryWrites || edit.history?.length || edit.future?.length || edit.alignments?.length) {
          throw new DOMException('Storage full', 'QuotaExceededError');
        }
      }
      return setItem.call(this, key, value);
    };
  }, savePrefix);
  await start(page);
  await addCut(page);
  await applyRange(page);
  await page.fill('#range-out', '2');
  await expect(page.locator('#save-state')).toContainText('Edit saved');
  await expect(page.locator('#save-state')).toContainText('history could not be saved');
  await expect(page.locator('#undo')).toBeEnabled();
  await page.evaluate(() => { window.rejectAllRecoveryWrites = true; });
  await page.fill('#range-out', '1.5');
  await expect(page.locator('#save-state')).toContainText('Autosave unavailable');
  await expect(page.locator('#range-out')).toHaveValue('1.5');

  const reopened = await reopen(page, context);
  await expect(reopened.locator('#save-state')).toContainText('history was not saved');
  await expect(reopened.locator('#cut-list')).toContainText('0:01.5');
  await expect(reopened.locator('#range-duration')).toHaveText('0:03.000 selected');
  await expect(reopened.locator('#range-out')).toHaveValue('2');
  await expect(reopened.locator('#undo')).toBeDisabled();
  await expect(reopened.locator('#redo')).toBeDisabled();
  await expect(reopened.locator('#undo-alignment')).toBeHidden();
});

test('a damaged Undo stack does not discard the edit, alignment history, or Redo', async ({ page, context }) => {
  await start(page);
  await setOffset(page, '0.5');
  await addCut(page);
  await applyRange(page);
  await page.click('#undo');
  await page.evaluate(prefix => {
    const key = Object.keys(localStorage).find(key => key.startsWith(prefix));
    const edit = JSON.parse(localStorage.getItem(key));
    edit.history = [{ cuts: [], trim: { start: 0, end: 100 }, slow: null }];
    localStorage.setItem(key, JSON.stringify(edit));
  }, savePrefix);

  const reopened = await reopen(page, context);
  await expect(reopened.locator('#save-state')).toContainText('Some history could not be restored');
  await expect(reopened.locator('#cut-list')).toContainText('0:01.5');
  await expect(reopened.locator('#undo')).toBeDisabled();
  await expect(reopened.locator('#undo-alignment')).toBeVisible();
  await reopened.click('#redo');
  await expect(reopened.locator('#range-duration')).toHaveText('0:03.000 selected');
});

test('legacy saves still restore the current edit and can start new history', async ({ page, context }) => {
  await start(page);
  await setOffset(page, '0.5');
  await addCut(page);
  await applyRange(page);
  await page.evaluate(prefix => {
    const key = Object.keys(localStorage).find(key => key.startsWith(prefix));
    const { offset, manual, cuts, trim, slow, drafts, shape, silent } = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ offset, manual, cuts, trim, slow, drafts, shape, silent }));
  }, savePrefix);

  const reopened = await reopen(page, context);
  await expect(reopened.locator('#offset')).toHaveValue('0.500');
  await expect(reopened.locator('#cut-list')).toContainText('0:01.5');
  await expect(reopened.locator('#range-duration')).toHaveText('0:03.000 selected');
  await expect(reopened.locator('#undo')).toBeDisabled();
  await expect(reopened.locator('#redo')).toBeDisabled();
  await expect(reopened.locator('#undo-alignment')).toBeHidden();
  await reopened.click('#reset-range');
  await reopened.click('#undo');
  await expect(reopened.locator('#range-duration')).toHaveText('0:03.000 selected');
});

test('a stale tab cannot overwrite or recreate another tab’s save', async ({ page, context }) => {
  test.setTimeout(60000);
  await start(page);
  await applyRange(page);

  const stale = await context.newPage();
  await stale.goto('/');
  await loadPair(stale);
  await expect(stale.locator('#undo')).toBeEnabled();
  await page.click('#undo');
  await expect(stale.locator('#save-state')).toContainText('Another tab changed this save');
  await stale.fill('#range-out', '1');

  const latest = await reopen(stale, context);
  await expect(latest.locator('#redo')).toBeEnabled();
  await expect(latest.locator('#range-out')).not.toHaveValue('1');
  latest.once('dialog', dialog => dialog.accept());
  await latest.click('#forget-edit');
  await expect(page.locator('#save-state')).toContainText('Another tab changed this save');
  await page.click('#redo');
  await expect(page.locator('#range-duration')).toHaveText('0:03.000 selected');

  const fresh = await context.newPage();
  await start(fresh);
  await expect(fresh.locator('#undo')).toBeDisabled();
  await expect(fresh.locator('#redo')).toBeDisabled();
});
