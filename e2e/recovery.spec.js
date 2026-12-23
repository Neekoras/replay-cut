import { expect, test } from '@playwright/test';

async function loadPair(page, reverse = false) {
  await page.goto('/');
  for (const angle of [2, 1]) {
    const clip = (angle === 1) !== reverse ? 'a' : 'b';
    await page.getByLabel(`Choose clip for angle ${angle}`).setInputFiles(`public/demo/camera-${clip}.mp4`);
  }
}

test('reopens the ordered local pair with the saved timeline and separate pending fields', async ({ page, context }) => {
  test.setTimeout(75000);
  await loadPair(page);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.fill('#offset', '-1.5');
  await page.locator('#offset').press('Tab');
  await page.click('#record');
  await page.locator('#timeline').fill('1');
  await page.keyboard.press('2');
  await page.click('#record');
  await page.fill('#range-out', '3');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.getByRole('button', { name: 'Apply slow motion', exact: true }).click();
  await page.selectOption('#export-shape', 'portrait');
  await page.check('#silent-export');
  await page.click('#cut-list button');
  await page.fill('#cut-time', '1.234');
  await page.fill('#range-out', '2');
  await page.fill('#slow-start', '0.4');
  await expect(page.locator('#save-state')).toContainText('Edit saved');
  await page.close();

  const swapped = await context.newPage();
  await loadPair(swapped, true);
  await expect(swapped.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await expect(swapped.locator('#cut-list button')).toHaveCount(0);
  await swapped.close();

  const restored = await context.newPage();
  await loadPair(restored);
  await expect(restored.locator('#save-state')).toContainText('Edit restored');
  await expect(restored.locator('#waves')).toBeVisible({ timeout: 15000 });
  await expect(restored.locator('#offset')).toHaveValue('-1.500');
  await expect(restored.locator('#cut-list button')).toContainText('0:01.0');
  await expect(restored.locator('#cut-time')).toHaveValue('1.234');
  await expect(restored.locator('#range-duration')).toHaveText('0:03.000 selected · 0:04.000 output');
  await expect(restored.locator('#range-out')).toHaveValue('2');
  await expect(restored.locator('#slow-start')).toHaveValue('0.4');
  await expect(restored.locator('#pending-edits')).toContainText('Apply range, Apply slow motion, Save cut');
  await expect(restored.locator('#export-shape')).toHaveValue('portrait');
  await expect(restored.locator('#silent-export')).toBeChecked();
  await expect(restored.locator('#download')).toBeHidden();
  restored.once('dialog', dialog => dialog.accept());
  await restored.click('#forget-edit');
  await restored.click('#play');
  await restored.close();
  const fresh = await context.newPage();
  await loadPair(fresh);
  await expect(fresh.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await expect(fresh.locator('#cut-list button')).toHaveCount(0);
});

test('storage refusal keeps editing usable without claiming to save', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
  });
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.fill('#range-out', '2');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#save-state')).toContainText('Autosave unavailable');
  await expect(page.locator('#range-duration')).toHaveText('0:02.000 selected');
  await expect(page.locator('#export')).toBeEnabled();
});
