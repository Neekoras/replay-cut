import { expect, test } from '@playwright/test';

test('range playback keeps switching and slowing while animation callbacks are suspended', async ({ page }) => {
  await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await button('Load demo').click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  await button('Record cuts').click();
  await page.locator('#timeline').fill('1.000');
  await page.locator('.angle[data-index="1"] .cut').click();
  await button('Stop recording').click();
  await expect(button('0:01.0 · Angle 2')).toBeVisible();
  await page.locator('#range-in').fill('0.5');
  await page.locator('#range-out').fill('2.5');
  await button('Apply range').click();
  await page.locator('#slow-start').fill('1.0');
  await page.locator('#slow-end').fill('2.0');
  await button('Apply slow motion').click();
  await button('Play range').click();
  await expect(page.locator('.screen')).toHaveAttribute('data-angle', '1', { timeout: 2000 });
  await expect.poll(() => page.locator('#video-a').evaluate(video => video.playbackRate)).toBe(0.5);
  await expect(button('Play')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#timeline')).toHaveValue('2.5');
});

test('editing a cut by thirty frames moves it by one second', async ({ page }) => {
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await button('Load demo').click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  await button('Record cuts').click();
  await page.locator('#timeline').fill('3');
  await page.locator('.angle[data-index="1"] .cut').click();
  await button('Stop recording').click();
  await button('0:03.0 · Angle 2').click();
  for (let frame = 0; frame < 30; frame++) await button('Move saved cut one frame later').click();
  await expect(page.getByLabel('Cut time (s)')).toHaveValue('4.000');
  const marker = page.locator('#cut-track button');
  for (let frame = 0; frame < 30; frame++) await marker.press('ArrowLeft');
  await expect(page.getByLabel('Cut time (s)')).toHaveValue('3.000');
});
