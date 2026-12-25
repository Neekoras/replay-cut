import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('a failed reconnect distinguishes decoder failure from an unsafe timeline without exposing file details', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'webkit', 'WebKit checks local track gaps and seeks before committing');
  test.setTimeout(90000);
  mkdirSync(info.outputDir, { recursive: true });
  const original = 'public/demo/camera-b.mp4';
  const delayed = info.outputPath('private-name-123.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', original, '-itsoffset', '0.5', '-i', original,
    '-map', '0:v', '-map', '1:a', '-c', 'copy', delayed]);
  await page.goto('/');
  const status = page.locator('#status');
  const picker = page.getByLabel('Choose clip for angle 2');
  await page.getByLabel('Choose clip for angle 1').setInputFiles('public/demo/camera-a.mp4');
  await picker.setInputFiles(original);
  await expect(status).toContainText('Audio matched', { timeout: 30000 });
  await page.fill('#range-in', '0.5');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  const saves = () => page.evaluate(() => Object.entries(localStorage));
  const before = await saves();
  expect(before.length).toBeGreaterThan(0);
  await picker.setInputFiles(delayed);
  await expect(status).toContainText('Your current clip was kept.');
  await expect(status).toContainText('[TRACK-GAP]');
  await expect(status).not.toContainText(/private-name|blob:|camera-b/);
  await page.locator('#video-b').evaluate(video => {
    video.src = 'data:video/mp4;base64,YmFk';
    video.load();
  });
  await expect(status).toContainText('[PLAYBACK]');
  await expect(status).not.toContainText('[TRACK-GAP]');
  await page.evaluate(() => {
    const proto = HTMLMediaElement.prototype;
    const time = Object.getOwnPropertyDescriptor(proto, 'currentTime');
    Object.defineProperty(proto, 'currentTime', { ...time, set(value) {
      if (this.id === 'video-b' && !this.isConnected && value === 0.25) {
        Object.defineProperty(proto, 'currentTime', time);
        value = 0.5;
      }
      time.set.call(this, value);
    } });
  });
  await picker.setInputFiles(original);
  await expect(status).toContainText('[SEEK]');
  await expect(status).toContainText('same original');
  await expect(status).not.toContainText(/re-export|kept|camera-b|blob:/);
  await picker.setInputFiles(original);
  await expect(status).toContainText('Original clip reconnected');
  await expect(status).not.toContainText(/\[(PLAYBACK|SEEK|TRACK-GAP)\]/);
  await expect(page.locator('#range-in')).toHaveValue('0.500');
  await expect(page.locator('#undo')).toBeEnabled();
  expect(await saves()).toEqual(before);
});
