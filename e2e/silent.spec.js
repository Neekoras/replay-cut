import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('warns only for a known missing Angle 1 track and allows silent export', async ({ page, browserName }, testInfo) => {
  test.setTimeout(60000);
  mkdirSync(testInfo.outputDir, { recursive: true });
  const silent = testInfo.outputPath('silent.mp4');
  // Use the baseline-profile fixtures needed by Linux mobile WebKit for blob seeks.
  const stage = testInfo.outputPath('stage.mp4');
  const crowd = testInfo.outputPath('crowd.mp4');
  for (const [input, output] of [['a', stage], ['b', crowd]]) {
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', `public/demo/camera-${input}.mp4`,
      '-t', '8', '-vf', 'scale=320:-2', '-c:v', 'libx264', '-profile:v', 'baseline', '-threads', '1',
      '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', output]);
  }
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', stage, '-an', '-c:v', 'copy', '-movflags', '+faststart', silent]);
  await page.goto('/');
  const first = page.getByLabel('Choose clip for angle 1');
  const warning = page.locator('#silent-replay');
  await first.setInputFiles(silent);
  await expect(warning).toBeVisible();
  await page.getByLabel('Choose clip for angle 2').setInputFiles(crowd);
  await expect(page.locator('#export')).toBeEnabled();
  await expect(page.locator('#sound')).toBeDisabled();
  await first.setInputFiles({ name: 'bad.mp4', mimeType: 'video/mp4', buffer: Buffer.from('bad') });
  await expect(page.locator('#status')).toContainText('could not play');
  await expect(warning).toBeVisible();
  if (browserName === 'chromium') {
    await page.fill('#range-out', '1');
    await page.getByRole('button', { name: 'Apply range' }).click();
    await page.click('#export');
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
    const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', await file.path()]);
    expect(streams.toString().trim()).toBe('video');
    page.once('dialog', dialog => dialog.accept());
  }
  await first.setInputFiles(stage);
  await expect(warning).toBeHidden();
  await expect(page.locator('#sound')).toBeEnabled();
});
