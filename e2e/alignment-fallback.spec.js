import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

async function mark(page, first, second) {
  await page.click('#align-visually');
  for (const [index, time] of [first, second].entries()) {
    const sample = page.getByLabel(`Angle ${index + 1} sample time in seconds`);
    await sample.fill(String(time));
    await sample.press('Enter');
  }
  await expect(page.locator('#apply-alignment')).toBeEnabled();
}

test('paired preview moves together and returns to the marks without committing', async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  const original = await page.inputValue('#offset');
  await mark(page, 5, 4);
  await page.click('#preview-both');
  await expect(page.locator('#apply-alignment')).toBeDisabled();
  const clocks = () => page.locator('.screen video').evaluateAll(nodes => nodes.map(node => node.currentTime));
  // Observe both displayed times and changing pixels on each side of the mark.
  const pairs = await page.evaluate(async () => {
    const times = [...document.querySelectorAll('.alignment-controls input')];
    const canvases = [...document.querySelectorAll('.alignment-frame canvas')];
    const thumb = document.createElement('canvas');
    const ctx = thumb.getContext('2d', { willReadFrequently: true });
    const samples = [];
    while (document.querySelector('#preview-both').getAttribute('aria-pressed') === 'true') {
      const [a, b] = times.map(input => input.valueAsNumber);
      if (a !== 5 && a !== samples.at(-1)?.[0]) {
        samples.push([a, b, ...canvases.map(canvas => {
          ctx.drawImage(canvas, 0, 0, 16, 9);
          return ctx.getImageData(0, 0, 16, 9).data.join(',');
        })]);
      }
      await new Promise(requestAnimationFrame);
    }
    return samples;
  });
  expect(pairs.length).toBeGreaterThan(5);
  expect(pairs[0][0]).toBeLessThan(4.85);
  expect(pairs.at(-1)[0]).toBeGreaterThan(5.1);
  for (const index of [2, 3]) expect(new Set(pairs.map(pair => pair[index])).size).toBeGreaterThan(5);
  for (const [a, b] of pairs) expect(Math.abs(a - b - 1)).toBeLessThanOrEqual(1 / 30 + 0.001);
  await expect(page.locator('#apply-alignment')).toBeEnabled({ timeout: 15000 });
  expect(await clocks()).toEqual([5, 4]);
  await expect(page.locator('#offset')).toHaveValue(original);
});

test('a single swell cannot override marks, including with native-only preview', async ({ page, isMobile }, info) => {
  test.setTimeout(60000);
  mkdirSync(info.outputDir, { recursive: true });
  await page.goto('/');
  for (const [i, [frequency, center]] of [[431, 2.7], [530, 2.07]].entries()) {
    const file = info.outputPath(`swell-${i}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
      `color=${i ? 'blue' : 'red'}:s=320x180:r=30:d=6`, '-f', 'lavfi', '-i',
      `aevalsrc=0.15*sin(2*PI*${frequency}*t)*exp(-((t-${center})/0.2)^2):s=48000:d=6`,
      '-vf', "drawbox=color=white:t=fill:enable='eq(n,75)'", '-c:v', 'libx264', '-threads', '1', '-c:a', 'aac', file]);
    await page.getByLabel(`Choose clip for angle ${i + 1}`).setInputFiles(file);
  }
  await expect(page.locator('#status')).toContainText('No clear audio match', { timeout: 15000 });
  const shortcut = page.locator('#quick-align');
  if (isMobile) {
    // Check before tap: Playwright would scroll an undiscoverable action into view.
    await expect(shortcut).toBeInViewport({ ratio: 1 });
    await shortcut.tap();
    await page.tap('#cancel-alignment');
    await expect(shortcut).toBeFocused();
    await expect(shortcut).toBeInViewport({ ratio: 1 });
  } else await expect(shortcut).toBeHidden();
  await page.evaluate(() => Object.defineProperty(window, 'VideoDecoder', { value: undefined }));
  await mark(page, 2.517, 2.517);
  await page.click('#preview-both');
  const pixels = () => page.locator('.alignment-frame canvas').evaluateAll(nodes =>
    nodes.map(canvas => canvas.getContext('2d').getImageData(40, 40, 1, 1).data[1] > 200));
  await expect.poll(pixels).toEqual([false, false]);
  const sample = page.getByLabel('Angle 1 sample time in seconds');
  await expect.poll(async () => Number(await sample.inputValue()), { timeout: 15000 }).toBeGreaterThan(2.7);
  await expect(page.locator('#apply-alignment')).toBeEnabled();
  await expect(page.locator('#alignment-feedback')).toContainText('Overlap after alignment');
  expect(await pixels()).toEqual([true, true]);
  await page.click('#apply-alignment');
  await expect(shortcut).toBeHidden();
  await page.click('#sync');
  await expect(page.locator('#status')).toContainText('No clear audio match', { timeout: 15000 });
  await expect(page.locator('#offset')).toHaveValue('0.000');
});

test('cancel and offset history preserve the original automatic match', async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  const original = await page.inputValue('#offset');
  await mark(page, 5, 4);
  await page.click('#preview-both');
  await page.keyboard.press('Escape');
  await expect(page.locator('#offset')).toHaveValue(original);
  await mark(page, 5, 4);
  await page.click('#apply-alignment');
  await page.click('#later');
  await expect(page.locator('#offset')).toHaveValue('1.033');
  await page.click('#undo-alignment');
  await expect(page.locator('#offset')).toHaveValue('1.000');
  await page.click('#undo-alignment');
  await expect(page.locator('#offset')).toHaveValue(original);
});

test('an incompatible Redo is available again after undoing alignment and the edit reopens', async ({ page, context }) => {
  test.setTimeout(60000);
  async function open(target) {
    await target.goto('/');
    await target.getByLabel('Choose clip for angle 1').setInputFiles('public/demo/camera-a.mp4');
    await target.getByLabel('Choose clip for angle 2').setInputFiles('public/demo/camera-b.mp4');
  }
  await open(page);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.fill('#offset', '0.5');
  await page.locator('#offset').press('Tab');
  await page.click('#record');
  await page.fill('#timeline', '1.5');
  await page.keyboard.press('2');
  await page.click('#record');
  await page.click('#undo');
  await mark(page, 5, 2);
  await expect(page.locator('#alignment-feedback')).toContainText('Redo');
  await page.click('#cancel-alignment');
  await expect(page.locator('#redo')).toBeEnabled();
  await mark(page, 5, 2);
  await page.click('#apply-alignment');
  await expect(page.locator('#redo')).toBeDisabled();
  await page.click('#undo-alignment');
  await page.click('#redo');
  await expect(page.locator('#cut-list')).toContainText('0:01.5');
  await mark(page, 5, 4);
  await page.click('#apply-alignment');
  await expect(page.locator('#cut-list')).toContainText('0:01.0');
  await page.close();
  const reopened = await context.newPage();
  await open(reopened);
  await expect(reopened.locator('#status')).toContainText('Saved alignment restored');
  await expect(reopened.locator('#offset')).toHaveValue('1.000');
  await expect(reopened.locator('#cut-list')).toContainText('0:01.0');
  await reopened.click('#undo-alignment');
  await expect(reopened.locator('#offset')).toHaveValue('0.500');
  await expect(reopened.locator('#cut-list')).toContainText('0:01.5');
});
