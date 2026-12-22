import { expect, test } from '@playwright/test';

test('narrow enlarged playback keeps Unmute, time and seeking reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await page.addStyleTag({ content: ':root { font-size: 200% }' });
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveText('Unmute');
  await page.click('#play');
  await expect(page.locator('#play')).toHaveText('Pause');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  for (const selector of ['#play', '#sound', '#time', '#timeline']) {
    const box = await page.locator(selector).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  await page.click('#play');
  await page.fill('#timeline', '4');
  await expect(page.locator('#time')).toContainText('0:04.000');
});
