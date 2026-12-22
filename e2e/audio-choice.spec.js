import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

test('preview mute keeps audio but silent export removes it and invalidates audible retries', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 and AAC rendering');
  test.setTimeout(120000);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range' }).click();
  const choice = page.getByRole('checkbox', { name: 'Export without audio' });
  const watch = page.getByRole('button', { name: 'Watch MP4' });
  const link = page.locator('#download');
  const streams = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    return execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', await download.path()])
      .toString().trim().split('\n').sort();
  };
  await page.click('#sound');
  await expect(choice).not.toBeChecked();
  await expect(choice).toHaveAccessibleDescription(/even if the preview is muted/);
  await page.click('#export');
  expect(await streams()).toEqual(['aac', 'h264']);
  const audible = await link.getAttribute('href');
  await choice.check();
  await expect(watch).toBeHidden();
  await expect(link).not.toHaveAttribute('href');
  expect(await page.evaluate(url => fetch(url).then(() => true, () => false), audible)).toBe(false);
  await page.click('#export');
  await expect(choice).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(page.locator('#export-status')).toHaveText('Export canceled.');
  await expect(link).toBeHidden();
  await page.evaluate(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = file => {
      if (file.type !== 'video/mp4') return create(file);
      URL.createObjectURL = create;
      throw new Error('Cannot publish MP4');
    };
  });
  await page.click('#export');
  await expect(page.locator('#export-status')).toContainText('Cannot publish MP4', { timeout: 30000 });
  await expect(link).toBeHidden();
  await expect(watch).toBeHidden();
  await page.click('#sound');
  await page.click('#export');
  expect(await streams()).toEqual(['h264']);
  await watch.click();
  await expect(page.locator('#movie-review video')).toHaveAttribute('src', await link.getAttribute('href'));
  await page.keyboard.press('Escape');
  await choice.uncheck();
  await expect(link).toBeHidden();
  await expect(watch).toBeHidden();
});
