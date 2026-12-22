import { expect, test } from '@playwright/test';

test('protects edits on navigation and disarms after the last Undo', async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  const guarded = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await guarded()).toBe(false);
  await page.fill('#range-in', '1');
  await page.getByRole('button', { name: 'Apply range' }).click();
  expect(await guarded()).toBe(true);
  await page.click('#undo');
  expect(await guarded()).toBe(false);
  await page.click('#export');
  expect(await guarded()).toBe(true);
  await page.click('#export');
  await expect(page.locator('#export-status')).toHaveText('Export canceled.');
  expect(await guarded()).toBe(false);
});

test('protects manual alignment alone until automatic alignment replaces it', async ({ page, browserName }) => {
  await page.goto('/');
  await page.click('#demo');
  const status = page.locator('#status');
  await expect(status).toContainText('Audio matched.', { timeout: 15000 });
  const guarded = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await page.click('#align-visually');
  for (const [angle, time] of [[1, '6'], [2, '4']]) {
    const sample = page.getByLabel(`Angle ${angle} sample time in seconds`);
    await sample.fill(time);
    await sample.press('Enter');
  }
  await page.getByRole('button', { name: 'Apply alignment' }).click();
  await expect(status).toContainText('Visual alignment applied.');
  expect(await guarded()).toBe(true);
  if (browserName === 'chromium') {
    const pending = page.waitForEvent('dialog', { timeout: 5000 });
    await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
    const dialog = await pending;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await expect(page.locator('#offset')).toHaveValue('2.000');
  }
  await page.getByRole('button', { name: 'Auto-sync' }).click();
  await expect(status).toContainText('Audio matched.', { timeout: 15000 });
  expect(await guarded()).toBe(false);
  await page.fill('#offset', '1');
  await page.locator('#offset').press('Tab');
  expect(await guarded()).toBe(true);
});

test('declining a browser reload preserves the same edit', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Browser confirmation UI tested in Chromium');
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  await page.fill('#range-in', '1');
  await page.getByRole('button', { name: 'Apply range' }).click();
  const pending = page.waitForEvent('dialog', { timeout: 5000 });
  await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
  const dialog = await pending;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(page.locator('#range-in')).toHaveValue('1.000');
  await page.click('#undo');
  await page.reload();
  await expect(page.locator('#status')).toHaveText('Add two clips to sync by sound.');
});
