import { expect, test } from '@playwright/test';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const offsetInput = page => page.getByLabel('Angle 2 offset (s)');
const times = page => page.locator('.screen video').evaluateAll(videos => videos.map(video => video.currentTime));

async function loadDemo(page) {
  await page.goto('/');
  await button(page, 'Load demo').click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
}

async function setOffset(page, offset) {
  await offsetInput(page).fill(String(offset));
  await offsetInput(page).press('Tab');
}

async function openAlignment(page) {
  await button(page, 'Align visually').click();
  const dialog = page.getByRole('dialog', { name: 'Align visually' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function sample(dialog, angle, seconds) {
  const field = dialog.getByRole('spinbutton', { name: `Angle ${angle} sample time in seconds` });
  await field.fill(String(seconds));
  await field.press('Enter');
}

async function seekEditor(page, seconds) {
  await page.locator('#timeline').evaluate((slider, time) => {
    slider.value = time;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, seconds);
}

test('searches either clip without advancing the other or changing the saved sync', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await loadDemo(page);
  const originalOffset = await offsetInput(page).inputValue();
  const originalTimes = await times(page);
  const dialog = await openAlignment(page);
  const apply = button(dialog, 'Apply alignment');
  await expect(apply).toBeInViewport({ ratio: 0.99 });
  await sample(dialog, 1, 3);
  await sample(dialog, 2, 2);
  await dialog.getByRole('slider', { name: 'Scrub Angle 1' }).press('PageUp');
  await expect(apply).toBeEnabled();
  expect((await times(page))[0]).toBeCloseTo(4, 3);
  const zoom = button(dialog, 'Magnify Angle 1 sample 2×');
  await zoom.click();
  await expect(zoom).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('.alignment-frame').nth(1)).toHaveAttribute('data-zoom', 'false');

  await button(dialog, 'Play Angle 1 sample').click();
  await expect(apply).toBeDisabled();
  await expect.poll(async () => (await times(page))[0]).toBeGreaterThan(4.25);
  expect((await times(page))[1]).toBeCloseTo(2, 3);
  await button(dialog, 'Pause Angle 1 sample').click();
  await expect(apply).toBeEnabled();
  const reference = (await times(page))[0];
  await button(dialog, 'Play Angle 2 sample').click();
  await expect.poll(async () => (await times(page))[1]).toBeGreaterThan(2.25);
  expect((await times(page))[0]).toBeCloseTo(reference, 3);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(offsetInput(page)).toHaveValue(originalOffset);
  await expect.poll(async () => (await times(page)).map(time => time.toFixed(3)))
    .toEqual(originalTimes.map(time => time.toFixed(3)));
  expect(await page.locator('.screen video').evaluateAll(videos => videos.map(video => [video.paused, video.muted])))
    .toEqual([[true, false], [true, true]]);
});

test('uses the decoded sample time when a browser clamps a seek', async ({ page }) => {
  await loadDemo(page);
  const dialog = await openAlignment(page);
  await sample(dialog, 1, 3);
  await sample(dialog, 2, 2);
  await expect(button(dialog, 'Apply alignment')).toBeEnabled();
  await page.locator('#video-a').evaluate(video => {
    const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    Object.defineProperty(video, 'currentTime', {
      get() { return time.get.call(this); },
      set(value) { time.set.call(this, value === 0 ? 0.009 : value); },
    });
  });

  await sample(dialog, 1, 0);
  await expect(dialog.getByRole('spinbutton', { name: 'Angle 1 sample time in seconds' })).toHaveValue('0.009');
  await button(dialog, 'Apply alignment').click();
  await expect(offsetInput(page)).toHaveValue('-1.991');
});

test('aligns independently sampled clips when the editor has no overlap', async ({ page }) => {
  await loadDemo(page);
  await setOffset(page, 100);
  await expect(page.locator('#status')).toContainText('no shared playback time');
  await expect(page.locator('#timeline')).toBeDisabled();

  const dialog = await openAlignment(page);
  const angle1 = dialog.getByRole('slider', { name: 'Scrub Angle 1' });
  const angle2 = dialog.getByRole('slider', { name: 'Scrub Angle 2' });
  const apply = button(dialog, 'Apply alignment');
  await angle1.press('End');
  await angle2.press('Home');
  await expect(dialog.getByRole('status')).toContainText('no usable shared playback');
  await expect(apply).toBeDisabled();
  const [duration] = await page.locator('.screen video').evaluateAll(videos => videos.map(video => video.duration));
  expect((await times(page))[0]).toBeCloseTo(duration, 3);

  await sample(dialog, 2, 4);
  await angle1.evaluate(slider => {
    for (const target of [3, 15, 2, 10]) {
      slider.value = target;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await expect(apply).toBeEnabled();
  await expect(dialog.locator('canvas:visible')).toHaveCount(2);
  expect(await times(page)).toEqual([10, 4]);
  await angle1.press('ArrowRight');
  await expect(apply).toBeEnabled();
  const [reference, candidate] = await times(page);
  expect(reference).toBeCloseTo(10 + 1 / 30, 4);
  expect(candidate).toBe(4);
  await apply.click();
  await expect(dialog).toBeHidden();
  await expect(button(page, 'Align visually')).toBeFocused();
  await expect(page.locator('#status')).toContainText('Visual alignment applied.');
  await expect(offsetInput(page)).toHaveValue('6.033');
  await expect(page.locator('#timeline')).toHaveValue('4');
  expect((await times(page))[0]).toBeCloseTo(reference, 4);
});

test('cancel restores the editor and apply keeps edit and Undo moments on Angle 1', async ({ page }) => {
  test.setTimeout(60_000);
  await loadDemo(page);
  await setOffset(page, 0.5);
  await button(page, 'Record cuts').click();
  await seekEditor(page, 3);
  await page.keyboard.press('2');
  await seekEditor(page, 6);
  await page.keyboard.press('1');
  await button(page, 'Stop recording').click();
  await page.locator('#range-in').fill('1.5');
  await page.locator('#range-out').fill('8');
  await button(page, 'Apply range').click();
  await page.locator('#slow-start').fill('2');
  await page.locator('#slow-end').fill('4');
  await button(page, 'Apply slow motion').click();
  await button(page, '0:03.0 · Angle 2').click();
  await page.locator('#cut-time').fill('4');
  await button(page, 'Save cut').click();

  const before = await times(page);
  const dialog = await openAlignment(page);
  const play = button(dialog, 'Play Angle 1 sample');
  await expect(play).toBeEnabled();
  await expect(dialog.locator('#visual-sync-title')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(play).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('slider', { name: 'Scrub Angle 1' })).toBeFocused();
  for (const key of ['1', '2', 'i', 'o', 'Space']) await dialog.locator('h2').press(key);
  await sample(dialog, 1, 6);
  await sample(dialog, 2, 5);
  await expect(button(dialog, 'Apply alignment')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button(page, 'Align visually')).toBeFocused();
  await expect(offsetInput(page)).toHaveValue('0.500');
  expect(await times(page)).toEqual(before);
  await expect(page.locator('.screen')).toHaveAttribute('data-angle', '1');
  await expect(button(page, 'Preview edit')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#range-in')).toHaveValue('1.500');
  await expect(page.locator('#cut-time')).toHaveValue('4.000');

  await openAlignment(page);
  await sample(dialog, 1, 5.75);
  await sample(dialog, 2, 5);
  await button(dialog, 'Step Angle 1 later by 1/30 second').click();
  await button(dialog, 'Apply alignment').click();
  await expect(offsetInput(page)).toHaveValue('0.783');
  expect((await times(page))[0]).toBeCloseTo(5.75 + 1 / 30, 4);
  await expect(page.locator('#range-in')).toHaveValue('1.217');
  await expect(page.locator('#range-out')).toHaveValue('7.717');
  await expect(page.locator('#slow-start')).toHaveValue('1.717');
  await expect(page.locator('#slow-end')).toHaveValue('3.717');
  await expect(page.locator('#cut-time')).toHaveValue('3.717');
  await button(page, '0:03.717 · Angle 2').click();
  expect((await times(page))[0]).toBeCloseTo(4.5, 4);
  await button(page, 'Undo').click();
  await button(page, '0:02.717 · Angle 2').click();
  expect((await times(page))[0]).toBeCloseTo(3.5, 4);

  await setOffset(page, 0.5);
  await expect(page.locator('#range-in')).toHaveValue('1.500');
  await expect(page.locator('#slow-start')).toHaveValue('2.000');
  await expect(button(page, '0:03.0 · Angle 2')).toBeVisible();
});

test('blocks losing an Undo-only cut and cancels pending samples on clip replacement', async ({ page }) => {
  await loadDemo(page);
  await setOffset(page, 0.5);
  await button(page, 'Record cuts').click();
  await seekEditor(page, 1.5);
  await page.keyboard.press('2');
  await button(page, 'Stop recording').click();
  await button(page, '0:01.5 · Angle 2').click();
  await button(page, 'Delete cut').click();
  await expect(page.locator('#cut-count')).toHaveText('0 switches');
  const dialog = await openAlignment(page);
  await sample(dialog, 1, 5);
  await sample(dialog, 2, 2);
  await expect(dialog.getByRole('status')).toContainText('outside shared playback');
  await expect(button(dialog, 'Apply alignment')).toBeDisabled();
  await button(dialog, 'Cancel').click();
  await expect(offsetInput(page)).toHaveValue('0.500');
  await button(page, 'Undo').click();
  await expect(button(page, '0:01.5 · Angle 2')).toBeVisible();

  await openAlignment(page);
  await sample(dialog, 1, 12);
  // Dispatch directly to exercise replacement while the modal makes the editor inert.
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#demo').dispatchEvent('click');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  await expect(page.locator('#cut-count')).toHaveText('0 switches');
  await openAlignment(page);
  await expect(button(dialog, 'Apply alignment')).toBeEnabled();
  await expect(dialog.getByRole('spinbutton', { name: 'Angle 1 sample time in seconds' })).toHaveValue('0.000');
});

test('visual alignment recovers after audio matching has failed', async ({ page }) => {
  await page.route('**/demo/*.mp4', route =>
    route.request().resourceType() === 'fetch' ? route.abort() : route.continue());
  await page.goto('/');
  await button(page, 'Load demo').click();
  const status = page.locator('#status');
  await expect(status).toContainText('Could not read both audio tracks.', { timeout: 15_000 });
  const dialog = await openAlignment(page);
  await sample(dialog, 1, 6);
  await sample(dialog, 2, 4);
  await button(dialog, 'Apply alignment').click();
  await expect(dialog).toBeHidden();
  await expect(status).toHaveText(/^Visual alignment applied\. Both angles share [\d.]+ seconds\.$/);
  await expect(offsetInput(page)).toHaveValue('2.000');
  await expect.poll(async () => (await times(page)).map(time => time.toFixed(3)))
    .toEqual(['6.000', '4.000']);
});

test('visual alignment supersedes an in-progress audio match', async ({ page }) => {
  // Hold the audio fetches while the original media requests load normally.
  const audioRequests = [];
  await page.route('**/demo/*.mp4', route => {
    if (route.request().resourceType() !== 'fetch') return route.continue();
    audioRequests.push(route);
  });
  await page.goto('/');
  await button(page, 'Load demo').click();
  await expect.poll(() => audioRequests.length, { timeout: 15_000 }).toBe(2);
  const dialog = await openAlignment(page);
  await sample(dialog, 1, 6);
  await sample(dialog, 2, 4);
  await button(dialog, 'Apply alignment').click();
  // The app already aborted these fetches. Finish clearing the test routes.
  await Promise.allSettled(audioRequests.map(route => route.abort()));
  await page.unroute('**/demo/*.mp4');
  await expect(page.locator('#status')).toContainText('Visual alignment applied.');
  await expect(offsetInput(page)).toHaveValue('2.000');
  await button(page, 'Auto-sync').click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
});
