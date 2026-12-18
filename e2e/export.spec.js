import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', ...args]);

async function seek(page, position) {
  await page.getByRole('slider').evaluate((slider, value) => {
    slider.value = value;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, position);
}

test('records switches, undoes a cut, and previews the remaining cuts', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByRole('status')).toContainText('Audio matched.');
  await page.getByRole('button', { name: 'Record cuts' }).click();
  await seek(page, 1.5);
  await page.keyboard.press('2');
  await seek(page, 2.5);
  await page.keyboard.press('1');
  await expect(page.getByRole('list', { name: 'Saved camera switches' }).getByRole('button')).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.getByRole('button', { name: 'Preview edit' })).toHaveAttribute('aria-pressed', 'true');
  await seek(page, 0);
  await expect(page.getByRole('button', { name: /Angle 1 Stage view/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '0:01.5 · Angle 2' }).click();
  await expect(page.getByRole('button', { name: /Angle 2 Crowd view/ })).toHaveAttribute('aria-pressed', 'true');
  const layout = await page.evaluate(() => ({
    screenWidth: document.querySelector('.screen').clientWidth,
    viewerWidth: document.querySelector('.viewer').clientWidth,
    controlsTop: document.querySelector('aside').getBoundingClientRect().top,
    editTop: document.querySelector('.edit-panel').getBoundingClientRect().top,
    fitsViewport: document.documentElement.scrollWidth <= innerWidth,
  }));
  expect(layout.screenWidth).toBe(layout.viewerWidth);
  expect(layout.controlsTop).toBeLessThan(layout.editTop);
  expect(layout.fitsViewport).toBe(true);
});

test('records a switch during demo playback and exports the online demo pair', async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'Chromium MP4 export target');
  test.setTimeout(60_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByRole('status')).toContainText('Audio matched.');
  await page.getByRole('button', { name: 'Record cuts' }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.locator('#video-a').evaluate(video => video.currentTime)).toBeGreaterThan(0.5);
  await page.keyboard.press('2');
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(page.getByRole('list', { name: 'Saved camera switches' }).getByRole('button')).toHaveCount(1);

  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(page.getByRole('status', { name: 'Export status' })).toHaveText('Export canceled.');
  await expect(page.getByRole('link', { name: 'Download MP4' })).toBeHidden();

  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('status', { name: 'Export status' })).toHaveText('MP4 ready to download.', { timeout: 45_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download MP4' }).click()]);
  const movie = testInfo.outputPath('demo-replay.mp4');
  await download.saveAs(movie);
  const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', movie]));
  expect(duration).toBeCloseTo(16.5, 0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('link', { name: 'Download MP4' })).toBeHidden();
});

test('downloads an MP4 with the saved angles and uninterrupted Angle 1 audio', async ({ page, browserName }, testInfo) => {
  // H.264/AAC encoding depends on the browser and OS. The preview tests above
  // still run in all three browser projects.
  test.skip(browserName !== 'chromium', 'Chromium MP4 export target');
  test.setTimeout(60_000);
  const fixtures = ['red', 'blue'].map((color, index) => {
    const path = testInfo.outputPath(`angle-${index + 1}.mp4`);
    mkdirSync(dirname(path), { recursive: true });
    ffmpeg(['-f', 'lavfi', '-i', `color=${color}:s=320x180:r=30`, '-f', 'lavfi', '-i',
      `sine=frequency=${index ? 880 : 440}:sample_rate=48000`, '-t', '4', '-c:v', 'libx264', '-c:a', 'aac', path]);
    return path;
  });
  await page.goto('/');
  await page.getByLabel('Choose clip for angle 1').setInputFiles(fixtures[0]);
  await page.getByLabel('Choose clip for angle 2').setInputFiles(fixtures[1]);
  const offset = page.getByLabel('Angle 2 offset (s)');
  await expect(offset).toBeEnabled();
  await offset.fill('0.5');
  await offset.press('Tab');
  await page.getByRole('button', { name: 'Record cuts' }).click();
  await seek(page, 1.5);
  await page.keyboard.press('2');
  await seek(page, 2.5);
  await page.keyboard.press('1');
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('status', { name: 'Export status' })).toHaveText('MP4 ready to download.', { timeout: 45_000 });

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download MP4' }).click()]);
  const movie = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(movie);

  const { format, streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', movie]));
  expect(streams.map(stream => stream.codec_name)).toEqual(['h264', 'aac']);
  expect(Number(format.duration)).toBeCloseTo(3.5, 1);
  for (const [timestamp, angle] of [['1.466667', 0], ['1.5', 1], ['2.466667', 1], ['2.5', 0]]) {
    const [r, , b] = ffmpeg(['-ss', timestamp, '-i', movie, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    expect(angle ? b - r : r - b).toBeGreaterThan(150);
  }
  const audio = ffmpeg(['-i', movie, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
  for (const start of [0.5, 1.75, 2.75]) {
    let crossings = 0;
    for (let sample = start * 8000; sample < (start + 0.25) * 8000; sample++) {
      if (audio.readInt16LE(sample * 2) > 0 && audio.readInt16LE((sample - 1) * 2) <= 0) crossings++;
    }
    expect(crossings).toBeGreaterThan(105);
    expect(crossings).toBeLessThan(115);
  }
});
