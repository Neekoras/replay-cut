import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';

test('an unavailable AAC encoder offers a deliberate video-only retry', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 rendering');
  test.setTimeout(60000);
  await page.setViewportSize({ width: 320, height: 640 });
  let blocked = 0;
  await page.route('**/mediabunny-aac-encoder-*.js', route => {
    blocked++;
    return route.abort();
  });
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  const choice = page.getByRole('checkbox', { name: 'Export without audio' });
  const status = page.locator('#export-status');
  const download = page.locator('#download');
  await page.click('#export');
  await expect(status).toContainText('Could not export:', { timeout: 15000 });
  expect(blocked).toBeGreaterThan(0);
  await expect(status).toContainText('AAC encoder');
  await expect(status).toContainText('Export without audio');
  await expect(choice).not.toBeChecked();
  await expect(choice).toBeEnabled();
  await expect(page.locator('#export')).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Watch MP4' })).toBeHidden();
  await expect(download).toBeHidden();
  await expect(page.locator('#range-out')).toHaveValue('1.000');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await choice.check();
  await page.click('#export');
  await expect(download).toBeVisible({ timeout: 20000 });
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name',
    '-of', 'csv=p=0', await file.path()]);
  expect(streams.toString().trim()).toBe('h264');
  await expect(status).not.toContainText('AAC encoder');
});

test('cancel takes priority over a delayed AAC module failure', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 rendering');
  const pattern = '**/mediabunny-aac-encoder-*.js';
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(pattern, async route => {
    await held;
    await route.abort();
  });
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  try {
    await Promise.all([page.waitForRequest(pattern, { timeout: 10000 }), page.click('#export')]);
    await page.getByRole('button', { name: 'Cancel export' }).click();
    await expect(page.locator('#export-status')).toHaveText('Export canceled.');
    await expect(page.getByRole('button', { name: 'Export MP4', exact: true })).toBeEnabled();
  } finally {
    release();
  }
  await expect(page.locator('#export-status')).toHaveText('Export canceled.');
  await expect(page.locator('#download')).toBeHidden();
  await expect(page.locator('#silent-export')).not.toBeChecked();
});

for (const chunk of ['export', 'mediabunny-aac-encoder']) {
  test(`cancel while ${chunk} is still loading and retry before it resolves`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Requires MP4 rendering');
    test.setTimeout(60000);
    const pattern = `**/${chunk}-*.js`;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(pattern, async route => {
      await held;
      await route.continue();
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    await page.click('#demo');
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
    await page.fill('#range-out', '1');
    await page.getByRole('button', { name: 'Apply range', exact: true }).click();
    const link = page.locator('#download');
    const status = page.locator('#export-status');
    let delayed;
    try {
      [delayed] = await Promise.all([page.waitForRequest(pattern, { timeout: 10000 }), page.click('#export')]);
      await page.getByRole('button', { name: 'Cancel export' }).click();
      await expect(status).toHaveText('Export canceled.');
      await expect(link).toBeHidden();
      await page.locator('#silent-export').check();
      await page.getByRole('button', { name: 'Export MP4', exact: true }).click();
      if (chunk !== 'export') await expect(link).toBeVisible({ timeout: 15000 });
    } finally {
      release();
    }
    const response = await delayed.response();
    expect(response.ok()).toBe(true);
    await response.finished();
    await expect(link).toBeVisible({ timeout: 20000 });
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(file.suggestedFilename()).toMatch(/-1\.mp4$/);
    const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name',
      '-of', 'csv=p=0', await file.path()]);
    expect(streams.toString().trim()).toBe('h264');
    await expect(status).toHaveText('MP4 ready to download.');
    expect(errors).toEqual([]);
  });
}

test('a late AAC flush failure offers a choice without blaming a particular track', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 rendering');
  test.setTimeout(60000);
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.evaluate(() => {
    // Fail only the AAC worker's final flush, after audio frames were accepted.
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.command?.type !== 'flush') return post.call(this, message, ...args);
      window.flushFailed = true;
      this.dispatchEvent(new MessageEvent('message', { data: {
        id: message.id, success: false, error: new Error('Simulated flush failure'),
      } }));
    };
  });
  await page.click('#export');
  const status = page.locator('#export-status');
  await expect(status).toContainText('Could not finish the MP4.', { timeout: 20000 });
  expect(await page.evaluate(() => window.flushFailed)).toBe(true);
  await expect(status).toContainText('Export without audio');
  await expect(status).not.toContainText('Angle 1');
  await expect(page.locator('#silent-export')).not.toBeChecked();
  await expect(page.locator('#download')).toBeHidden();
});
