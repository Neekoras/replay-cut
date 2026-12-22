import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { input });
const probe = (file, entries) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
  '-show_entries', entries, '-of', 'json', file]));

test('a slow-motion cut holds each incoming variable-rate frame until its timestamp changes', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 export');
  test.setTimeout(60000);
  mkdirSync(info.outputDir, { recursive: true });
  await page.goto('/');
  for (const [angle, fps] of [60, 50].entries()) {
    // Nine vertical bars encode the camera bit and the original frame number.
    const pixels = Buffer.alloc(144 * 81 * fps * 3);
    for (let frame = 0; frame < fps * 3; frame++) {
      const row = Buffer.alloc(144);
      for (let bit = 0; bit < 9; bit++) {
        if ((angle * 256 + frame) & (1 << bit)) row.fill(255, bit * 16, (bit + 1) * 16);
      }
      pixels.fill(row, frame * 144 * 81, (frame + 1) * 144 * 81);
    }
    const file = info.outputPath(`camera-${angle}.mp4`);
    const extra = angle ? ['-vf', 'select=not(between(n\\,45\\,47)+between(n\\,49\\,50)),scale=288:162']
      : ['-f', 'lavfi', '-i', 'aevalsrc=sin(2*PI*440*t)*between(t\\,1.14\\,1.20):s=48000:d=3', '-c:a', 'aac', '-vf', 'scale=288:162'];
    ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '144x81', '-r', String(fps), '-i', '-', ...extra,
      '-fps_mode', 'vfr', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', file], pixels);
    if (angle) {
      const frames = probe(file, 'frame=pts_time').frames;
      expect(frames.slice(44, 47).map(f => Number(f.pts_time))).toEqual([.88, .96, 1.02]);
    }
    await page.getByLabel(`Choose clip for angle ${angle + 1}`).setInputFiles(file);
  }
  await page.fill('#offset', '0.205');
  await page.locator('#offset').blur();
  await page.click('#record');
  await page.locator('#timeline').fill('0.935');
  await page.keyboard.press('2');
  await page.click('#record');
  await page.fill('#range-in', '0.2');
  await page.fill('#range-out', '1.7');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.fill('#slow-start', '0.5');
  await page.fill('#slow-end', '1.3');
  await page.getByRole('button', { name: 'Apply slow motion', exact: true }).click();
  await page.click('#export');
  await expect(page.locator('#download')).toBeVisible({ timeout: 25000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const file = info.outputPath('render.mp4');
  await download.saveAs(file);
  const [video] = probe(file, 'stream=duration,nb_frames').streams;
  expect(Number(video.duration)).toBeCloseTo(2.3, 3);
  expect(Number(video.nb_frames)).toBe(69);
  const bars = ffmpeg(['-i', file, '-vf', 'scale=9:1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
  const ids = Array.from({ length: 69 }, (_, i) => bars.subarray(i * 9, i * 9 + 9)
    .reduce((id, value, bit) => id + (value > 127 ? 1 << bit : 0), 0));
  // Independent timeline in 1/3000 s ticks: one output frame advances 100 ticks
  // normally and 50 at half speed. Switch on output frame 36 (source 0.950s).
  const incoming = Array.from({ length: 150 }, (_, i) => i).filter(i => ![45, 46, 47, 49, 50].includes(i));
  const expected = Array.from({ length: 69 }, (_, i) => {
    const time = i < 9 ? 600 + 100 * i : i < 57 ? 1500 + 50 * (i - 9) : 3900 + 100 * (i - 57);
    if (i < 36) return Math.floor((time + 615) / 50); // Overlap begins at 0.205s in Angle 1.
    return 256 + incoming.findLast(frame => frame * 60 <= time);
  });
  expect(bars.length).toBe(69 * 9);
  expect(ids).toEqual(expected);
  const pcm = ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
  // Angle 1 starts at 0.205s. Its tone begins 0.435s into the half-speed section.
  const samples = Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(i * 2));
  const loud = sample => Math.abs(sample) > 8000;
  expect(Math.abs(samples.findIndex(loud) / 8000 - 1.17)).toBeLessThan(.01);
  expect(Math.abs(samples.findLastIndex(loud) / 8000 - 1.29)).toBeLessThan(.01);
  // Check every 10 ms across the cut, excluding the AAC edges. At half speed
  // the original 440 Hz tone should complete 22 cycles in the middle 100 ms.
  const middle = samples.slice(1.18 * 8000, 1.28 * 8000);
  for (let i = 0; i < middle.length; i += 80) {
    expect(middle.slice(i, i + 80).filter(loud).length).toBeGreaterThan(40);
  }
  const cycles = middle.filter((value, i) => value > 0 && middle[i - 1] <= 0).length;
  expect(Math.abs(cycles - 22)).toBeLessThanOrEqual(1);
});
