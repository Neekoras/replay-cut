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

for (const index of [0, 1]) {
  test(`reconnecting local Angle ${index + 1} keeps the live edit after decoder failure`, async ({ page, browserName }) => {
    test.setTimeout(120000);
    const prompts = [];
    page.on('dialog', async dialog => {
      prompts.push(dialog.message());
      await dialog.dismiss();
    });
    await page.goto('/');
    const files = ['public/demo/camera-a.mp4', 'public/demo/camera-b.mp4'];
    const choose = (angle, file) => page.getByLabel(`Choose clip for angle ${angle + 1}`).setInputFiles(file);
    for (const [angle, file] of files.entries()) await choose(angle, file);
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 30000 });
    await page.fill('#offset', '-2');
    await page.locator('#offset').press('Tab');
    await page.click('#record');
    await page.fill('#timeline', '1.5');
    await page.keyboard.press('2');
    await page.click('#record');
    for (const end of ['3', '2.5']) {
      await page.fill('#range-out', end);
      await page.getByRole('button', { name: 'Apply range', exact: true }).click();
    }
    await page.click('#undo');
    const downloadDigest = async () => {
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
      return createHash('sha256').update(readFileSync(await file.path())).digest('hex');
    };
    let original;
    if (browserName !== 'firefox' && index === 1) {
      await page.click('#export');
      await expect(page.locator('#download')).toBeVisible({ timeout: 45000 });
      original = await downloadDigest();
    }
    await page.fill('#slow-start', '0.45');
    await page.fill('#range-in', '0.25');
    const saved = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
    const before = await saved();
    const videos = ['#video-a', '#video-b'];
    const other = await page.locator(videos[1 - index]).getAttribute('src');
    await page.locator(videos[index]).evaluate(video => {
      video.src = 'data:video/mp4;base64,YmFk';
      video.load();
    });
    await expect(page.locator('#status')).toContainText(`Angle ${index + 1} stopped playing`);
    await choose(index, files[1 - index]);
    await expect.poll(() => prompts.length).toBe(1);
    expect(prompts[0]).toContain('Redo history');
    await choose(index, files[index]);
    await expect(page.locator('#setup')).toBeHidden();
    expect(prompts).toHaveLength(1);
    await expect(page.locator(videos[1 - index])).toHaveAttribute('src', other);
    await expect(page.locator('#offset')).toHaveValue('-2.000');
    await expect(page.locator('#cut-list')).toContainText('0:01.5');
    await expect(page.locator('#range-duration')).toHaveText('0:03.000 selected');
    await expect(page.locator('#range-in')).toHaveValue('0.25');
    await expect(page.locator('#slow-start')).toHaveValue('0.45');
    expect(await saved()).toEqual(before);
    if (original) expect(await downloadDigest()).toBe(original);
    await page.fill('#range-in', '0');
    await page.click('#redo');
    await expect(page.locator('#range-duration')).toHaveText('0:02.500 selected');
    await page.click('#undo');
    await expect(page.locator('#range-duration')).toHaveText('0:03.000 selected');
    await page.click('#play');
    await expect.poll(() => page.locator('#video-a').evaluate(video => !video.paused)).toBe(true);
  });
}
