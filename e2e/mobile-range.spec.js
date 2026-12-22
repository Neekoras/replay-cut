import { expect, test } from '@playwright/test';

test.describe('touch recording', () => {
  test.use({ hasTouch: true });
  test('saves a switch and stops without scrolling away from playback', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    await page.tap('#demo');
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
    await page.tap('#record');
    const y = await page.evaluate(() => scrollY);
    for (const selector of ['.screen', '#play', '#timeline', '#record', '.angle:last-child .cut']) {
      await expect(page.locator(selector)).toBeInViewport({ ratio: .99 });
    }
    await page.tap('#play');
    await expect.poll(() => page.locator('#video-a').evaluate(v => v.currentTime)).toBeGreaterThan(.3);
    await page.tap('.angle:last-child .cut');
    await expect(page.locator('#cut-count')).toHaveText('1 switch');
    expect(await page.evaluate(() => scrollY)).toBe(y);
    await page.tap('#record');
    await expect(page.locator('#preview')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.screen')).toBeInViewport({ ratio: .99 });
    await expect(page.locator('.edit-actions #record')).toHaveText('Record cuts');
  });
  for (const width of [540, 667]) test(`landscape ${width} shows the replay and keyboard stop keeps playback in reach`, async ({ page }) => {
    await page.setViewportSize({ width, height: 375 });
    await page.goto('/');
    await page.tap('#demo');
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
    await page.tap('#record');
    for (const selector of ['.screen', '#play', '#timeline', '#record', '.angle:last-child .cut']) {
      await expect(page.locator(selector)).toBeInViewport({ ratio: .99 });
    }
    await page.tap('#play');
    await page.setViewportSize({ width: 375, height: 667 });
    await page.locator('#record').focus();
    await page.evaluate(() => scrollBy(0, 280));
    await page.locator('#record').press('Enter');
    await expect(page.locator('#play')).toBeFocused();
    await expect(page.locator('#play')).toBeInViewport();
    await expect(page.locator('.screen')).toBeInViewport();
  });
});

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
