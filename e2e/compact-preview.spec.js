import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 568, height: 320 }, hasTouch: true });

test('both pictures and Stop stay in view on short landscape screens', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await page.tap('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.tap('#align-visually');
  const preview = page.locator('#preview-both');
  await expect(preview).toBeEnabled();
  await expect(preview).toBeInViewport({ ratio: 0.99 });
  const footer = await page.locator('.alignment-footer').boundingBox();
  for (const control of await page.locator('.alignment-frame canvas, #visual-sync [data-step]').all()) {
    await expect(control).toBeInViewport({ ratio: 0.99 });
    const box = await control.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
  }
  await preview.tap();
  await expect(preview).toHaveText('Stop preview');
  await expect(preview).toBeInViewport({ ratio: 0.99 });
  await page.getByRole('button', { name: 'Stop preview' }).tap();
  await expect(page.locator('#apply-alignment')).toBeEnabled();
  await expect(page.locator('.alignment-controls').first()).toBeVisible();
  await expect(preview).toBeInViewport({ ratio: 0.99 });
  await preview.tap();
  await expect(preview).toHaveText('Stop preview');
  for (const frame of await page.locator('.alignment-frame').all()) {
    await expect(frame).toBeInViewport({ ratio: 0.99, timeout: 1000 });
  }
  await expect(preview).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('#apply-alignment')).toBeEnabled({ timeout: 15000 });
  await expect(preview).toHaveText('Preview both');
  await expect(preview).toBeInViewport({ ratio: 0.99 });
});
