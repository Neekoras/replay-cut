import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
});

test('both audio lanes follow the overlap and the same pointer and keyboard scrubber', async ({ page }) => {
  const waveform = page.locator('#waves');
  await expect(waveform).toBeVisible();
  const lanes = () => waveform.locator('canvas').evaluate(canvas => {
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    return [0, 1].map(row => {
      const data = ctx.getImageData(0, row * height / 2, width, height / 2).data;
      return Array.from({ length: width }, (_, x) => {
        let filled = 0;
        for (let i = x * 4 + 3; i < data.length; i += width * 4) if (data[i]) filled++;
        return filled;
      });
    });
  });
  const initial = await lanes();
  for (const lane of initial) expect(Math.max(...lane)).toBeGreaterThan(3);
  await page.fill('#offset', '1.5');
  await page.locator('#offset').press('Tab');
  const moved = await lanes();
  for (const row of [0, 1]) expect(moved[row]).not.toEqual(initial[row]);
  const timeline = page.locator('#timeline');
  await timeline.click();
  const mid = Number(await timeline.inputValue());
  expect(mid / Number(await timeline.getAttribute('max'))).toBeCloseTo(0.5, 2);
  await expect.poll(() => page.locator('#video-a').evaluate(v => v.currentTime)).toBeCloseTo(mid + 1.5, 2);
  await timeline.press('ArrowRight');
  expect(Number(await timeline.inputValue()) - mid).toBeCloseTo(1 / 30, 2);
});

test('Play waits for a late follower, can be canceled and keeps advancing after a switch', async ({ page }) => {
  await page.waitForFunction(() => [...document.querySelectorAll('.screen video')].every(v => !v.seeking));
  const play = page.locator('#play');
  await page.evaluate(() => {
    const follower = document.querySelector('#video-b');
    Object.defineProperty(follower, 'seeking', { configurable: true, value: true });
    window.started = [];
    for (const video of document.querySelectorAll('.screen video')) {
      video.addEventListener('play', () => window.started.push(video.id));
    }
  });
  await play.click();
  await expect(play).toHaveText('Pause');
  await play.click();
  await page.evaluate(() => {
    const follower = document.querySelector('#video-b');
    delete follower.seeking;
    follower.dispatchEvent(new Event('seeked'));
  });
  await expect(play).toHaveText('Play');
  expect(await page.evaluate(() => window.started)).toEqual([]);
  // Simulate WebKit resolving play() before Angle 2's decoder begins advancing.
  await page.evaluate(() => {
    const follower = document.querySelector('#video-b');
    const play = follower.play.bind(follower);
    follower.play = async () => { setTimeout(play, 250); };
  });
  await play.click();
  await page.waitForFunction(() => document.querySelector('#video-a').currentTime > 0.4);
  expect(await page.evaluate(() => window.started.slice(0, 2))).toEqual(['video-b', 'video-a']);
  await page.click('.angle[data-index="1"] .cut');
  const samples = await page.evaluate(async () => {
    const offset = Number(document.querySelector('#offset').value);
    const [a, b] = document.querySelectorAll('.screen video');
    const result = [];
    for (let i = 0; i < 30; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      result.push([a.currentTime, b.currentTime, Math.abs(a.currentTime - offset - b.currentTime)]);
    }
    return result;
  });
  for (const index of [0, 1]) expect(samples.at(-1)[index] - samples[0][index]).toBeGreaterThan(2.4);
  expect(samples.slice(-10).every(([, , drift]) => drift < 0.18)).toBe(true);
  await expect(play).toHaveText('Pause');
  await play.click();
  await expect(play).toHaveText('Play');
});
