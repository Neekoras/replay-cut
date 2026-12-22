import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

const stage = 'public/demo/camera-a.mp4';
const crowd = 'public/demo/camera-b.mp4';

async function loadDemo(page) {
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByRole('status')).toContainText('Audio matched.');
}

const getTimes = page => page.locator('video').evaluateAll(videos => videos.map(video => video.currentTime));

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('starts empty with replay controls disabled', async ({ page }) => {
  await expect(page.getByRole('status')).toHaveText('Add two clips to sync by sound.');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Auto-sync' })).toBeDisabled();
  await expect(page.getByLabel('Angle 2 offset (s)')).toBeDisabled();
});

test('matches the demo, switches while playing, seeks and restarts', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await loadDemo(page);
  const offset = Number(await page.getByLabel('Angle 2 offset (s)').inputValue());
  expect(Math.abs(offset + 2.54)).toBeLessThan(0.06);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await getTimes(page))[0]).toBeGreaterThan(0.4);
  const [before] = await getTimes(page);
  await page.getByRole('button', { name: /Angle 2 Crowd view/ }).click();
  await expect(page.getByRole('button', { name: /Angle 2 Crowd view/ })).toHaveAttribute('aria-pressed', 'true');
  const [after] = await getTimes(page);
  expect(after).toBeGreaterThanOrEqual(before);
  await expect.poll(async () => {
    const [a, b] = await getTimes(page);
    return Math.abs(a - offset - b);
  }).toBeLessThan(0.18);

  await page.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(page.locator('#video-a')).toHaveJSProperty('muted', true);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const timeline = page.getByRole('slider');
  await timeline.press('End');
  await expect.poll(async () => (await getTimes(page))[0]).toBeGreaterThan(16);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await getTimes(page))[0]).toBeLessThan(1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await timeline.press('Home');
  await expect.poll(async () => (await getTimes(page))[0]).toBeLessThan(0.06);
  await expect.poll(async () => Math.abs((await getTimes(page))[1] + offset)).toBeLessThan(0.06);
  expect(errors).toEqual([]);
});

test('updates both live previews and nudges sync without moving the reference playhead', async ({ page }) => {
  await loadDemo(page);
  const previews = () => page.locator('.angle canvas').evaluateAll(canvases => canvases.map(canvas => canvas.toDataURL()));
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await getTimes(page))[0]).toBeGreaterThan(0.5);
  const initialFrames = await previews();
  await expect.poll(async () => (await previews()).every((frame, index) => frame !== initialFrames[index])).toBe(true);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  const [reference] = await getTimes(page);
  const offsetInput = page.getByLabel('Angle 2 offset (s)');
  const initialOffset = Number(await offsetInput.inputValue());
  await page.getByRole('button', { name: 'Move Angle 2 one replay frame later' }).click();
  const offset = Number(await offsetInput.inputValue());
  expect(offset - initialOffset).toBeCloseTo(1 / 30, 3);
  await expect.poll(async () => {
    const [a, b] = await getTimes(page);
    return Math.max(Math.abs(a - reference), Math.abs(b - (reference - offset)));
  }).toBeLessThan(0.015);
  await page.getByRole('button', { name: 'Move Angle 2 one replay frame earlier' }).click();
  expect(Number(await offsetInput.inputValue())).toBe(initialOffset);
});

test('recovers from no overlap and matches local files in reverse order', async ({ page }) => {
  await loadDemo(page);
  const offset = page.getByLabel('Angle 2 offset (s)');
  await offset.fill('100');
  await offset.press('Tab');
  await expect(page.getByRole('status')).toContainText('no shared playback time');
  await expect(page.getByRole('slider')).toBeDisabled();
  await page.getByRole('button', { name: 'Auto-sync' }).click();
  await expect(page.getByRole('status')).toContainText('Audio matched.');

  await page.getByLabel('Choose clip for angle 1').setInputFiles(crowd);
  await page.getByLabel('Choose clip for angle 2').setInputFiles(stage);
  await expect(page.locator('.angle .clip-name')).toHaveText(['camera-b.mp4', 'camera-a.mp4']);
  await expect(page.getByRole('status')).toContainText('Audio matched.');
  expect(Math.abs(Number(await offset.inputValue()) - 2.54)).toBeLessThan(0.06);
  await expect(page.getByText('Demo footage:')).toBeHidden();
});

test('does not end the replay if the follower reaches its end first', async ({ page }) => {
  await loadDemo(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await getTimes(page))[0]).toBeGreaterThan(0.25);
  await page.locator('#video-b').evaluate(video => {
    video.currentTime = video.duration;
    video.dispatchEvent(new Event('ended'));
  });
  await expect.poll(async () => (await getTimes(page))[1]).toBeLessThan(8);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  expect((await getTimes(page))[0]).toBeLessThan(8);
});

test('reports a missing demo and can reload it', async ({ page }) => {
  await page.route('**/demo/camera-b.mp4', route => route.abort());
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByRole('status')).toContainText('Demo clips are missing.');
  await expect(page.getByRole('slider')).toBeDisabled();
  await page.unroute('**/demo/camera-b.mp4');
  await loadDemo(page);
});

test('reports unreadable video and allows replacement', async ({ page }) => {
  const first = page.getByLabel('Choose clip for angle 1');
  await first.setInputFiles({ name: 'invalid.mp4', mimeType: 'video/mp4', buffer: Buffer.from('invalid') });
  await expect(page.getByRole('status')).toContainText('could not play');
  await expect(page.getByRole('slider')).toBeDisabled();
  await page.getByLabel('Choose clip for angle 2').setInputFiles(crowd);
  await expect.poll(() => page.locator('#video-b').evaluate(video => video.readyState)).toBeGreaterThan(0);
  await expect(page.getByRole('status')).toContainText('Angle 1 could not play');
  await first.setInputFiles(stage);
  await expect(page.getByRole('status')).toContainText('Audio matched.');
});

test('offers manual alignment when a clip has no audio', async ({ page }, testInfo) => {
  const silent = testInfo.outputPath('silent.mp4');
  mkdirSync(dirname(silent), { recursive: true });
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', crowd, '-an', '-c:v', 'copy', silent]);
  await page.getByLabel('Choose clip for angle 1').setInputFiles(stage);
  await page.getByLabel('Choose clip for angle 2').setInputFiles(silent);
  await expect(page.getByRole('status')).toContainText(/Could not read both audio tracks|No clear audio match/);
  const offset = page.getByLabel('Angle 2 offset (s)');
  await offset.fill('-2.54');
  await offset.press('Tab');
  await expect(page.getByRole('status')).toHaveText('Manual offset applied.');
  await expect(page.getByRole('slider')).toBeEnabled();
});

test('retains manual alignment for clips above the auto-sync duration limit', async ({ page }, testInfo) => {
  const long = testInfo.outputPath('long.mp4');
  mkdirSync(dirname(long), { recursive: true });
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-stream_loop', '3', '-i', stage, '-c', 'copy', long]);
  await page.getByLabel('Choose clip for angle 1').setInputFiles(long);
  await page.getByLabel('Choose clip for angle 2').setInputFiles(crowd);
  await expect(page.getByRole('status')).toContainText('Auto-sync supports clips up to 60 seconds.');
  await expect(page.getByLabel('Angle 2 offset (s)')).toBeEnabled();
  await expect(page.getByRole('slider')).toBeEnabled();
});
