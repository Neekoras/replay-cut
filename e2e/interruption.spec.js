import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, viewport: { width: 375, height: 667 } });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.tap('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 30000 });
});

test('a reference interruption pauses both angles and keeps the recorded switch editable', async ({ page }) => {
  const offset = Number(await page.locator('#offset').inputValue());
  await page.tap('#record');
  await page.tap('#play');
  const reference = page.locator('#video-a');
  await expect.poll(() => reference.evaluate(video => !video.paused && video.currentTime > .3)).toBe(true);
  await page.tap('.angle:last-child .cut');
  await expect(page.locator('#cut-count')).toHaveText('1 switch');

  // A media interruption can pause the audible video without using our transport.
  const interrupted = await reference.evaluate(video => {
    video.pause();
    return video.currentTime;
  });
  await expect(page.locator('#play')).toHaveText('Play');
  await expect(page.locator('#video-b')).toHaveJSProperty('paused', true);
  await expect.poll(() => page.locator('#video-b').evaluate(video => video.currentTime))
    .toBeCloseTo(interrupted - offset, 2);
  await page.tap('#play');
  await expect.poll(() => reference.evaluate(video => video.currentTime)).toBeGreaterThan(interrupted + .2);
  await expect(page.locator('#video-b')).toHaveJSProperty('paused', false);
  await expect.poll(() => page.evaluate(offset => Math.abs(document.querySelector('#video-a').currentTime -
    offset - document.querySelector('#video-b').currentTime), offset)).toBeLessThan(.18);
  await expect(page.locator('#record')).toHaveText('Stop recording');
  await page.tap('#play');
  await page.tap('#record');
  await page.tap('#undo');
  await expect(page.locator('#cut-count')).toHaveText('0 switches');
  await page.tap('#redo');
  await expect(page.locator('#cut-count')).toHaveText('1 switch');
  expect(Number(await page.locator('#offset').inputValue())).toBe(offset);
});

test('an interrupted reference start rewinds the follower to the paused moment', async ({ page }) => {
  await page.evaluate(() => {
    const a = document.querySelector('#video-a');
    const b = document.querySelector('#video-b');
    const play = a.play.bind(a);
    a.play = async () => {
      delete a.play;
      await play();
      b.currentTime = a.currentTime - Number(document.querySelector('#offset').value) + .2;
      a.pause();
      window.interrupted = true;
      throw new DOMException('Interrupted', 'AbortError');
    };
  });
  await page.tap('#play');
  await page.waitForFunction(() => window.interrupted, null, { timeout: 10000 });
  await expect(page.locator('#play')).toHaveText('Play');
  await expect(page.locator('#video-b')).toHaveJSProperty('paused', true);
  await expect.poll(() => page.evaluate(() => document.querySelector('#video-a').currentTime -
    Number(document.querySelector('#offset').value) - document.querySelector('#video-b').currentTime)).toBeCloseTo(0, 2);
  await page.tap('#play');
  await expect(page.locator('#video-a')).toHaveJSProperty('paused', false);
});

test('a paused reference cannot restart a loop before its pause event is delivered', async ({ page }) => {
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  // Simulate a frame observing the paused media state before the queued pause event.
  await page.evaluate(() => {
    const a = document.querySelector('#video-a');
    let starts = 0;
    a.addEventListener('play', () => starts++);
    const schedule = window.requestAnimationFrame;
    window.requestAnimationFrame = callback => schedule(time => {
      // Let one normal loop complete before interrupting the second pass.
      if (starts >= 2 && !a.paused && !a.seeking && a.currentTime > .1 && window.requestAnimationFrame !== schedule) {
        window.requestAnimationFrame = schedule;
        a.pause();
        const { set } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
        Object.defineProperty(a, 'currentTime', { configurable: true, get: () => .9995, set });
        callback(time);
        delete a.currentTime;
        window.interrupted = true;
      } else callback(time);
    });
  });
  await page.tap('#loop-range');
  await page.waitForFunction(() => window.interrupted, null, { polling: 100, timeout: 15000 });
  await expect(page.locator('#loop-range')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#play')).toHaveText('Play');
  await expect(page.locator('#video-b')).toHaveJSProperty('paused', true);
});
