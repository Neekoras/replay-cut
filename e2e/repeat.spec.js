import { expect, test } from '@playwright/test';

test('keeps a ready download through a canceled or failed retry, then replaces it once', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 export');
  test.setTimeout(60000);
  await page.addInitScript(() => {
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    window.released = [];
    URL.revokeObjectURL = url => { window.released.push(url); revoke(url); };
    URL.createObjectURL = file => {
      if (window.failDownload) throw new Error('No local URL');
      return create(file);
    };
  });
  await page.clock.setFixedTime(new Date('2026-12-22T07:00:00Z'));
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range' }).click();
  const link = page.locator('#download');
  const status = page.locator('#export-status');
  const download = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(await file.failure()).toBeNull();
    return file.suggestedFilename();
  };
  await page.click('#export');
  await expect(link).toBeVisible({ timeout: 20000 });
  const url = await link.getAttribute('href');
  const name = await download();
  expect(name).toBe('replay-cut-20261222T070000000Z-1.mp4');
  expect(await download()).toBe(name);
  await page.click('#export');
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(status).toContainText('Export canceled. Previous MP4 still available.');
  await page.evaluate(() => { window.failDownload = true; });
  await page.click('#export');
  await expect(status).toContainText('No local URL', { timeout: 15000 });
  await expect(link).toHaveAttribute('href', url);
  expect(await download()).toBe(name);
  await page.evaluate(() => { window.failDownload = false; });
  await page.click('#export');
  await expect(status).toHaveText('MP4 ready to download.', { timeout: 15000 });
  expect(await download()).toBe('replay-cut-20261222T070000000Z-2.mp4');
  expect(await page.evaluate(old => window.released.filter(url => url === old), url)).toEqual([url]);
  await page.click('#undo');
  await expect(link).toBeHidden();
});
