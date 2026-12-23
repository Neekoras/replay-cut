import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', ...args]);

for (const audio of [false, true]) for (const order of ['ab', 'ba']) {
  test(`${audio ? 'weak' : 'silent'} ${order}: aligned flash survives a camera cut`, async ({ page, browserName }, info) => {
    test.skip(browserName !== 'chromium', 'Requires H.264 export');
    test.setTimeout(60000);
    mkdirSync(info.outputDir, { recursive: true });
    await page.goto('/');
    for (const [index, id] of [...order].entries()) {
      const file = info.outputPath(`${id}.mp4`);
      const tone = `sine=frequency=${id === 'a' ? 431 : 719}:sample_rate=48000:duration=6`;
      ffmpeg(['-f', 'lavfi', '-i', `color=${id === 'a' ? 'red' : 'blue'}:s=320x180:r=30:d=6`,
        ...(audio ? ['-f', 'lavfi', '-i', tone, '-af', 'volume=0.1', '-c:a', 'aac'] : []),
        '-vf', `drawbox=color=white:t=fill:enable='eq(n,${id === 'a' ? 75 : 45})'`,
        '-c:v', 'libx264', '-threads', '1', file]);
      await page.getByLabel(`Choose clip for angle ${index + 1}`).setInputFiles(file);
    }
    await expect(page.locator('#status')).toContainText('Align visually', { timeout: 15000 });
    await expect(page.locator('#offset')).toHaveValue('0.000');
    await page.click('#align-visually');
    for (const [index, id] of [...order].entries()) {
      const input = page.getByLabel(`Angle ${index + 1} sample time in seconds`);
      await input.fill(id === 'a' ? '2.517' : '1.517');
      await input.press('Enter');
    }
    await page.click('#preview-both');
    await expect(page.locator('#apply-alignment')).toBeEnabled({ timeout: 12000 });
    const green = await page.locator('.alignment-frame canvas').evaluateAll(canvases =>
      canvases.map(canvas => canvas.getContext('2d').getImageData(40, 40, 1, 1).data[1]));
    expect(Math.min(...green)).toBeGreaterThan(210);
    await page.click('#apply-alignment');
    await page.click('#sync');
    await expect(page.locator('#status')).toContainText('Align visually');
    await expect(page.locator('#offset')).toHaveValue(order === 'ab' ? '1.000' : '-1.000');
    await page.click('#record');
    await page.fill('#timeline', '1');
    await page.keyboard.press('2');
    await page.click('#record');
    await page.fill('#range-out', '2');
    await page.getByRole('button', { name: 'Apply range', exact: true }).click();
    await page.click('#export');
    await expect(page.locator('#download')).toBeVisible({ timeout: 25000 });
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
    const file = info.outputPath('aligned.mp4');
    await download.saveAs(file);
    const rgb = ffmpeg(['-i', file, '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    const frames = Array.from({ length: rgb.length / 3 }, (_, i) =>
      rgb[i * 3 + 1] > 210 ? 'W' : rgb[i * 3] > rgb[i * 3 + 2] ? 'a' : 'b');
    expect(frames.join('')).toBe(order[0].repeat(30) + order[1].repeat(15) + 'W' + order[1].repeat(14));
    const codec = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries',
      'stream=codec_name', '-of', 'csv=p=0', file]).toString().trim();
    expect(codec).toBe(audio ? 'aac' : '');
    if (!audio) return;
    // Measure the Angle 1 tone in every 20 ms window, including across the cut.
    const pcm = ffmpeg(['-i', file, '-ar', '48000', '-ac', '1', '-f', 'f32le', '-']);
    const hz = order === 'ab' ? 431 : 719;
    for (let start = 0; start < 96000; start += 960) {
      let x = 0, y = 0;
      for (let i = start; i < start + 960; i++) {
        const phase = 2 * Math.PI * i * hz / 48000;
        x += Math.cos(phase) * pcm.readFloatLE(i * 4);
        y += Math.sin(phase) * pcm.readFloatLE(i * 4);
      }
      expect(Math.hypot(x, y) / 480).toBeGreaterThan(.006);
    }
  });
}
