import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  await page.fill('#offset', '0.5');
  await page.locator('#offset').press('Tab');
  await expect(page.locator('#offset')).toHaveValue('0.500');
  await page.click('#record');
  await page.fill('#timeline', '1.5');
  await page.keyboard.press('2');
  await page.click('#record');
  await expect(page.locator('#cut-count')).toHaveText('1 switch');
});

test('restores mixed edits in order and branches only on a new edit', async ({ page }) => {
  const apply = page.getByRole('button', { name: 'Apply range' });
  await page.fill('#range-in', '1');
  await apply.click();
  await page.fill('#slow-start', '1');
  await page.fill('#slow-end', '2');
  await page.getByRole('button', { name: 'Apply slow motion' }).click();
  for (let n = 0; n < 3; n++) await page.click('#undo');
  await expect(page.locator('#cut-count')).toHaveText('0 switches');
  await expect(page.locator('#undo')).toBeDisabled();
  await page.click('#redo');
  await expect(page.locator('#cut-count')).toHaveText('1 switch');
  await page.click('#redo');
  await expect(page.locator('#range-in')).toHaveValue('1.000');
  await apply.click();
  await page.click('#redo');
  await expect(page.locator('#slow-summary')).toContainText('0.5×');
  await page.click('#undo');
  await page.fill('#range-in', '0.5');
  await apply.click();
  await expect(page.locator('#redo')).toBeDisabled();
});

test('realignment keeps reachable Redo steps up to the first lost moment', async ({ page }) => {
  await page.fill('#range-in', '1');
  await page.fill('#range-out', '4');
  await page.getByRole('button', { name: 'Apply range' }).click();
  await page.fill('#slow-start', '0');
  await page.fill('#slow-end', '2');
  await page.getByRole('button', { name: 'Apply slow motion' }).click();
  for (let n = 0; n < 3; n++) await page.click('#undo');
  await page.fill('#offset', '1');
  await page.locator('#offset').press('Tab');
  await expect(page.locator('#redo')).toBeEnabled();
  await page.click('#redo');
  await expect(page.getByRole('button', { name: '0:01.0 · Angle 2' })).toBeVisible();
  await page.click('#redo');
  await expect(page.locator('#range-in')).toHaveValue('0.500');
  await expect(page.locator('#range-out')).toHaveValue('3.500');
  await expect(page.locator('#redo')).toBeDisabled();
  await expect(page.locator('#remove-slow')).toBeDisabled();
});

test('keeps the source frame on realignment and drops incompatible redo', async ({ page }) => {
  const offset = page.locator('#offset');
  await page.click('#undo');
  await offset.fill('1');
  await offset.press('Tab');
  await page.click('#redo');
  await expect(page.getByRole('button', { name: '0:01.0 · Angle 2' })).toBeVisible();
  await page.click('#undo');
  await offset.fill('3');
  await offset.press('Tab');
  await expect(offset).toHaveValue('3.000');
  await expect(page.locator('#redo')).toBeDisabled();
});
