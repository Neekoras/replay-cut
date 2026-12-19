import { expect, test } from '@playwright/test';

test('range playback reveals the picture and transport on a short phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Load demo').click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  await expect(page.locator('#camera-mode')).toHaveText('Camera buttons preview only.');
  await button('Record cuts').click();
  await expect(page.locator('#camera-mode')).toContainText('Choose an angle to save a switch');
  await expect(page.getByRole('button', { name: /^Angle 2 / })).toBeInViewport({ ratio: 0.99 });
  await expect(button('Preview edit')).toHaveAttribute('aria-pressed', 'false');
  const slider = page.getByRole('slider', { name: 'Replay position in seconds' });
  await slider.fill('3');
  await slider.press('2');
  await expect(button('0:03.0 · Angle 2')).toBeVisible();
  await button('Stop recording').click();
  await expect(page.locator('#camera-mode')).toHaveText('Camera buttons preview only.');

  for (const action of ['Play range', 'Loop range']) {
    await button(action).scrollIntoViewIfNeeded();
    await expect(page.locator('.screen')).not.toBeInViewport();
    if (action === 'Play range') await button(action).click();
    else await button(action).press('Enter');
    await expect(page.locator('.screen')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Pause')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Mark In')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Mark Out')).toBeInViewport({ ratio: 0.99 });
    if (action === 'Loop range') await expect(button('Pause')).toBeFocused();
    await button('Pause').click();
  }
});
