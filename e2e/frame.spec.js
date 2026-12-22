import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('mixed angles fit the chosen frame and never leak pixels across a switch', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Requires H.264 rendering');
  test.setTimeout(90000);
  mkdirSync(info.outputDir, { recursive: true });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  for (const [i, source] of ['red:s=180x320:r=60', 'blue:s=320x180:r=24'].entries()) {
    const file = info.outputPath(`angle-${i}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=${source}:d=3`,
      '-vf', 'drawbox=color=white:w=iw:h=ih:t=14', '-c:v', 'libx264', '-threads', '1', file]);
    await page.getByLabel(`Choose clip for angle ${i + 1}`).setInputFiles(file);
  }
  const shape = page.getByRole('combobox', { name: 'MP4 frame' });
  await expect(shape).toHaveValue('landscape');
  await expect(shape).toHaveAccessibleDescription(/without cropping/);
  await expect(shape).toBeEnabled();
  await page.click('#record');
  await expect(shape).toBeDisabled();
  for (const [time, key] of [['1', '2'], ['2', '1']]) {
    await page.locator('#timeline').fill(time);
    await page.keyboard.press(key);
  }
  await page.click('#record');
  const link = page.locator('#download');
  const watch = page.getByRole('button', { name: 'Watch MP4' });
  for (const [width, height] of [[1280, 720], [720, 1280]]) {
    const portrait = width < height;
    if (portrait) {
      const old = await link.getAttribute('href');
      await shape.focus();
      await shape.press('ArrowDown');
      await expect(shape).toHaveValue('portrait');
      await expect(link).toBeHidden();
      await expect(watch).toBeHidden();
      expect(await page.evaluate(url => fetch(url).then(() => true, () => false), old)).toBe(false);
      await page.click('#export');
      await expect(shape).toBeDisabled();
      await page.getByRole('button', { name: 'Cancel export' }).click();
      await expect(shape).toBeEnabled();
      await expect(shape).toHaveValue('portrait');
    }
    await expect(page.locator('#export-summary')).toContainText(`${width}×${height}`);
    await page.click('#export');
    await expect(link).toBeVisible({ timeout: 25000 });
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
    const path = await file.path();
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'stream=codec_name,width,height,nb_frames', '-of', 'json', path]));
    expect(streams).toEqual([{ codec_name: 'h264', width, height, nb_frames: '90' }]);
    for (const time of [0.5, 1.5, 2.5]) {
      const rgb = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-ss', String(time), '-i', path,
        '-frames:v', '1', '-vf', 'scale=160:160', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
      const pixel = (x, y) => Array.from(rgb.subarray((y * 160 + x) * 3, (y * 160 + x) * 3 + 3));
      const tall = time !== 1.5;
      expect(pixel(80, 80)[tall ? 0 : 2]).toBeGreaterThan(200);
      for (const point of [[2, 80], [157, 80], [80, 2], [80, 157]]) {
        const bar = portrait !== tall && (tall ? point[1] === 80 : point[0] === 80);
        if (bar) expect(Math.max(...pixel(...point))).toBeLessThan(20);
        else expect(Math.min(...pixel(...point))).toBeGreaterThan(210);
      }
    }
    await watch.click();
    const video = page.locator('#movie-review video');
    await expect(video).toBeInViewport({ ratio: .99 });
    const box = await video.boundingBox();
    expect(box.width / box.height).toBeCloseTo(width / height, 2);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    const dialog = page.getByRole('dialog');
    const close = dialog.getByRole('button', { name: 'Close' });
    await expect(close).toBeInViewport({ ratio: .99 });
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    for (const [w, h] of [[568, 320], [667, 240]]) {
      await page.setViewportSize({ width: w, height: h });
      await expect(close).toBeInViewport({ ratio: .99 });
      await expect(video).toBeInViewport({ ratio: .99 });
      expect(await dialog.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
      expect((await video.boundingBox()).height).toBeGreaterThanOrEqual(90);
    }
    // Use the native player's keyboard action instead of calling play() directly.
    await video.focus();
    await page.keyboard.press('Space');
    await expect.poll(() => video.evaluate(el => el.currentTime)).toBeGreaterThan(.1);
    await video.evaluate(el => { el.src = 'data:video/mp4;base64,YmFk'; });
    const alert = dialog.getByRole('alert');
    await expect(alert).toBeInViewport({ ratio: .99 });
    await expect(alert).toContainText('download');
    await expect(close).toBeFocused();
    await close.click();
    await expect(watch).toBeFocused();
    await watch.click();
    await expect(alert).toBeHidden();
    await expect(video).toBeVisible();
    await expect(video).toHaveAttribute('src', await link.getAttribute('href'));
    await page.keyboard.press('Escape');
    await expect(watch).toBeFocused();
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await page.setViewportSize({ width: 375, height: 667 });
  }
});
