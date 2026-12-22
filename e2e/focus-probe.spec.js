import { expect, test } from '@playwright/test';

test('Tab skips unavailable Play and keeps the slider focused when the first frame arrives', async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  const video = page.locator('#video-a');
  await video.evaluate(el => Object.defineProperty(el, 'seeking', { configurable: true, value: true }));
  await page.getByRole('button', { name: 'Align visually', exact: true }).click();
  const play = page.getByRole('button', { name: 'Play Angle 1 sample' });
  const scrub = page.getByRole('slider', { name: 'Scrub Angle 1' });
  await expect(play).toBeDisabled();
  await expect(page.locator('#visual-sync-title')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(scrub).toBeFocused();
  await video.evaluate(el => {
    delete el.seeking;
    el.dispatchEvent(new Event('seeked'));
  });
  await expect(play).toBeEnabled();
  await expect(scrub).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(play).toBeFocused();
});
