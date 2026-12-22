import { expect, test } from '@playwright/test';

test('a temporary negative probe does not prevent a later export', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium MP4 export target');
  await page.addInitScript(() => {
    const original = VideoEncoder.isConfigSupported;
    VideoEncoder.isConfigSupported = async config => ({ config, supported: false });
    window.restoreSupport = () => { VideoEncoder.isConfigSupported = original; };
  });
  await page.goto('/');
  await page.click('#demo');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.evaluate(() => window.restoreSupport());
  await expect(page.locator('#status')).toContainText('Audio matched.');
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range' }).click();
  await page.click('#export');
  await expect(page.locator('#download')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('alert')).toBeHidden();
});

test('warns before editing without preventing preview when the encoder is missing', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'VideoEncoder', { value: undefined }));
  await page.goto('/');
  await expect(page.locator('#encoder-warning')).toBeHidden();
  await page.click('#demo');
  await expect(page.getByRole('alert')).toContainText('H.264 encoding');
  await expect(page.locator('#status')).toContainText('Audio matched.');
  await page.click('#play');
  await expect.poll(() => page.locator('#video-a').evaluate(video => video.currentTime)).toBeGreaterThan(0.1);
  await page.click('#export');
  await expect(page.locator('#export-status')).toContainText('cannot encode H.264');
  await expect(page.locator('#download')).toBeHidden();
  await expect(page.locator('#record')).toBeEnabled();
});
