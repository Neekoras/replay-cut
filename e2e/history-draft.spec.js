import { test, expect } from '@playwright/test';

test('cut history keeps other drafts and asks before replacing unsaved cut fields', async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.click('#record');
  await page.locator('#timeline').fill('1');
  await page.keyboard.press('2');
  await page.click('#record');
  const cut = page.locator('#cut-list button');
  await cut.click();
  await page.fill('#cut-time', '1.301');
  await page.fill('#range-out', '2');
  await page.fill('#slow-start', '0.25');
  await page.click('#cut-editor button[type=submit]');
  const pending = page.locator('#pending-edits');
  const messages = [];
  let discard = false;
  page.on('dialog', dialog => {
    messages.push(dialog.message());
    return discard ? dialog.accept() : dialog.dismiss();
  });
  for (const [action, time] of [['undo', '0:01.0'], ['redo', '0:01.301']]) {
    await page.click(`#${action}`);
    await expect(cut).toContainText(time);
    await expect(page.locator('#range-out')).toHaveValue('2');
    await expect(page.locator('#slow-start')).toHaveValue('0.25');
    await expect(pending).toContainText('Apply range, Apply slow motion');
  }
  expect(messages).toEqual([]);
  await cut.click();
  await page.fill('#cut-time', '1.5');
  await page.click('#undo');
  expect(messages).toHaveLength(1);
  await expect(cut).toContainText('0:01.301');
  await expect(page.locator('#cut-time')).toHaveValue('1.5');
  await expect(page.locator('#redo')).toBeDisabled();
  discard = true;
  await page.click('#undo');
  await expect(cut).toContainText('0:01.0');
  await expect(pending).not.toContainText('Save cut');
  await expect(pending).toContainText('Apply range, Apply slow motion');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#range-duration')).toHaveText('0:02.000 selected');
});
