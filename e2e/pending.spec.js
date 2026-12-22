import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
});

test('only changed fields prompt for Apply or Save, including copied times', async ({ page }) => {
  const notice = page.locator('#pending-edits');
  await page.fill('#range-in', '0.0');
  await expect(notice).toBeEmpty();
  await page.click('#record');
  await page.locator('#timeline').evaluate(input => {
    input.value = '1.5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.keyboard.press('2');
  await page.click('#record');
  await page.click('#cut-list button');
  await page.selectOption('#cut-angle', '0');
  await expect(notice).toContainText('Save cut');
  await page.selectOption('#cut-angle', '1');
  await expect(notice).toBeEmpty();
  await page.fill('#cut-time', '1.7');
  await page.fill('#range-out', '');
  await page.getByRole('button', { name: 'Use In and Out' }).click();
  await expect(page.locator('#export')).toHaveAccessibleDescription(/Apply range, Apply slow motion, Save cut/);
  await page.getByRole('button', { name: 'Apply slow motion' }).click();
  await expect(page.locator('#range-out')).toHaveValue('');
  await expect(notice).toContainText('Apply range, Save cut');
  await page.fill('#range-out', '2');
  await page.getByRole('button', { name: 'Save cut' }).click();
  await expect(notice).toContainText('Apply range');
  await expect(notice).not.toContainText('Save cut');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('#cut-list button')).toContainText('0:01.5');
  await expect(page.locator('#range-out')).toHaveValue('2');
  await expect(notice).toContainText('Apply range');
  await expect(notice).not.toContainText('Save cut');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#range-duration')).toContainText('0:02.000 selected');
  await expect(notice).toBeEmpty();
});

test('unapplied range survives cancel with the previous MP4 until applied', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires MP4 rendering');
  test.setTimeout(90000);
  await page.setViewportSize({ width: 320, height: 640 });
  const link = page.locator('#download');
  await page.fill('#range-out', '2');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#export')).toHaveAccessibleDescription(/2.00 s/);
  await page.click('#export');
  await expect(link).toBeVisible({ timeout: 30000 });
  const url = await link.getAttribute('href');
  await page.fill('#range-out', '1');
  await expect(link).toHaveAccessibleDescription(/Apply range.*last export/);
  await expect(page.getByRole('button', { name: 'Watch MP4' })).toHaveAccessibleDescription(/last export/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.click('#export');
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(page.locator('#export-status')).toContainText('Previous MP4 still available');
  await expect(link).toHaveAttribute('href', url);
  await expect(page.locator('#range-out')).toHaveValue('1');
  await expect(page.locator('#export')).toHaveAccessibleDescription(/Apply range/);
  await page.getByRole('button', { name: 'Apply range' }).click();
  await expect(link).toBeHidden();
  await expect(page.locator('#pending-edits')).toBeEmpty();
  await expect(page.locator('#export')).toHaveAccessibleDescription(/1.00 s/);
});
