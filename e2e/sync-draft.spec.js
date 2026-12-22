import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('failed Auto-sync keeps typed times and the previously exported file', async ({ page, browserName }, info) => {
  test.setTimeout(60000);
  mkdirSync(info.outputDir, { recursive: true });
  const path = info.outputPath('no-track.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:size=160x90:rate=30:duration=4',
    '-c:v', 'libx264', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p', path]);
  await page.goto('/');
  for (const angle of [1, 2]) await page.getByLabel(`Choose clip for angle ${angle}`).setInputFiles(path);
  const status = page.locator('#status');
  await expect(status).toContainText('Could not read both audio tracks');
  const link = page.locator('#download');
  let previous;
  if (browserName === 'chromium') {
    await page.click('#export');
    await expect(link).toBeVisible({ timeout: 20000 });
    previous = await link.getAttribute('href');
  }
  await page.fill('#range-out', '2');
  await page.fill('#slow-end', '');
  await page.selectOption('#slow-rate', '0.25');
  await page.click('#sync');
  await expect(page.locator('#sync')).toBeEnabled();
  await expect(status).toContainText('Could not read both audio tracks');
  await expect(page.locator('#range-out')).toHaveValue('2');
  await expect(page.locator('#slow-end')).toHaveValue('');
  await expect(page.locator('#slow-rate')).toHaveValue('0.25');
  await expect(page.locator('#pending-edits')).toContainText('Apply range, Apply slow motion');
  if (previous) await expect(link).toHaveAttribute('href', previous);
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(link).toBeHidden();
  await expect(page.locator('#range-duration')).toHaveText('0:02.000 selected');
});

test('matching the same overlap again keeps the selected switch draft', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.click('#record');
  await page.locator('#timeline').fill('1');
  await page.locator('.angle[data-index="1"] .cut').click();
  await page.click('#record');
  await page.click('#cut-list button');
  await page.fill('#cut-time', '1.5');
  await page.selectOption('#cut-angle', '0');
  await page.click('#sync');
  await expect(page.locator('#sync')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#status')).toContainText('Audio matched.');
  await expect(page.locator('#cut-time')).toHaveValue('1.5');
  await expect(page.locator('#cut-angle')).toHaveValue('0');
  await expect(page.locator('#pending-edits')).toContainText('Save cut');
});

test('changing the overlap by Auto-sync requires a choice before dropping drafts', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await page.click('#demo');
  const status = page.locator('#status');
  await expect(status).toContainText('Audio matched.', { timeout: 20000 });
  const original = await page.inputValue('#offset');
  await page.fill('#offset', '1');
  await page.locator('#offset').blur();
  await expect(status).toContainText('Manual offset applied.');
  await page.fill('#range-out', '2');
  const prompts = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await page.click('#sync');
  await expect(status).toContainText('Kept the current alignment', { timeout: 20000 });
  await expect(page.locator('#offset')).toHaveValue('1.000');
  await expect(page.locator('#range-out')).toHaveValue('2');
  await expect(page.locator('#pending-edits')).toContainText('Apply range');
  await page.click('#sync');
  await expect(status).toContainText('Audio matched.', { timeout: 20000 });
  await expect(page.locator('#offset')).toHaveValue(original);
  await expect(page.locator('#pending-edits')).toBeEmpty();
  expect(prompts).toEqual(Array(2).fill(expect.stringContaining('Discard unapplied edits')));
});
