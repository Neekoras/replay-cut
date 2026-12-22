import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
});

test('only pending fields protect against reload and replacement until restored', async ({ page, browserName }) => {
  const guarded = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await guarded()).toBe(false);
  await page.fill('#range-in', '0.5');
  expect(await guarded()).toBe(true);
  if (browserName === 'chromium') {
    const pending = page.waitForEvent('dialog', { timeout: 5000 });
    await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
    const dialog = await pending;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
  }
  await expect(page.locator('#range-in')).toHaveValue('0.5');
  await page.fill('#range-in', '0');
  expect(await guarded()).toBe(false);
  await page.fill('#slow-end', '');
  expect(await guarded()).toBe(true);
  const messages = [];
  page.on('dialog', async dialog => {
    messages.push(dialog.message());
    await dialog.dismiss();
  });
  await page.click('#demo');
  await expect.poll(() => messages).toEqual([expect.stringContaining('Unapplied edits')]);
  await expect(page.locator('#slow-end')).toHaveValue('');
  await page.fill('#slow-end', '1');
  expect(await guarded()).toBe(false);
  await page.selectOption('#slow-rate', '0.25');
  expect(await guarded()).toBe(true);
  await page.selectOption('#slow-rate', '0.5');
  expect(await guarded()).toBe(false);
});

test('manual offset can be rejected without losing the old timeline or draft', async ({ page }) => {
  const original = await page.inputValue('#offset');
  await page.fill('#range-out', '2');
  const messages = [];
  page.on('dialog', async dialog => {
    messages.push(dialog.message());
    if (messages.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await page.fill('#offset', '1');
  await page.locator('#offset').press('Tab');
  await expect(page.locator('#offset')).toHaveValue(original);
  await expect(page.locator('#range-out')).toHaveValue('2');
  await expect(page.locator('#pending-edits')).toContainText('Apply range');
  await page.fill('#offset', '1');
  await page.locator('#offset').press('Tab');
  await expect(page.locator('#offset')).toHaveValue('1.000');
  await expect(page.locator('#pending-edits')).toBeEmpty();
  expect(messages).toEqual(Array(2).fill(expect.stringContaining('Discard unapplied edits')));
});
