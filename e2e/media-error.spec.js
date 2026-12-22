import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

async function breakClip(page) {
  await page.locator('#video-b').evaluate(video => {
    video.src = 'data:video/mp4;base64,YmFk';
    video.load();
  });
  await expect(page.locator('#setup')).toBeVisible();
  await expect(page.locator('#export')).toBeDisabled();
}

test('an unavailable source keeps the last MP4 until a replacement is accepted', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 rendering');
  test.setTimeout(60000);
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.click('#export');
  const link = page.locator('#download');
  await expect(link).toBeVisible({ timeout: 35000 });
  const url = await link.getAttribute('href');
  const digest = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
    return createHash('sha256').update(readFileSync(await file.path())).digest('hex');
  };
  const before = await digest();
  await page.fill('#range-out', '0.8');
  await page.fill('#offset', '0.2');
  await expect(page.locator('#offset')).toBeFocused();
  await breakClip(page);
  await expect(page.locator('#status')).toContainText('Angle 2 stopped playing');
  await expect(page.locator('#offset')).toHaveValue('-2.540');
  await expect(link).toHaveAttribute('href', url);
  await expect(page.locator('#range-out')).toHaveValue('0.8');
  await expect(page.locator('#pending-edits')).toContainText('0.8');
  expect(await digest()).toBe(before);
  await page.getByRole('button', { name: 'Watch MP4' }).click();
  await expect(page.locator('#movie-review video')).toHaveAttribute('src', url);
  await page.keyboard.press('Escape');
  const prompts = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await page.click('#demo');
  await expect.poll(() => prompts.length).toBe(1);
  expect(prompts[0]).toContain('Unapplied edits');
  expect(prompts[0]).toContain('MP4 download link');
  expect(await digest()).toBe(before);
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await expect(link).toBeHidden();
  await expect(page.locator('#pending-edits')).toBeEmpty();
  expect(await page.evaluate(old => fetch(old).then(() => true, () => false), url)).toBe(false);
});

test('source loss aborts a stalled retry before releasing the media request', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 rendering');
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.click('#export');
  const link = page.locator('#download');
  await expect(link).toBeVisible({ timeout: 20000 });
  const url = await link.getAttribute('href');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const pattern = '**/demo/camera-a.mp4';
  await page.route(pattern, async route => {
    await held;
    await route.abort();
  });
  try {
    await Promise.all([page.waitForRequest(pattern, { timeout: 10000 }), page.click('#export')]);
    await breakClip(page);
    await expect(page.locator('#export-status')).toContainText('Previous MP4 still available.');
    await expect(link).toHaveAttribute('href', url);
    const watch = page.getByRole('button', { name: 'Watch MP4' });
    await expect(watch).toBeEnabled();
    await watch.click();
    await expect(page.locator('#movie-review video')).toHaveAttribute('src', url);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
  expect(errors).toEqual([]);
});

test('a draft alone remains readable and guarded after a decoder error', async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.fill('#slow-end', '3.25');
  await breakClip(page);
  await expect(page.locator('#pending-edits')).toContainText('3.25');
  expect(await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
  await expect(page.locator('#download')).toBeHidden();
});
