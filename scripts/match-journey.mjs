// Exercise a local /replay-cut/ production build with the generated match pair.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, devices, expect, webkit } from '@playwright/test';
import { preview } from 'vite';
import { traceMatch } from './trace-match.mjs';

const [, , engine, web, pair, output, option] = process.argv;
assert(process.argv.length <= 7 && (!option || ['--trace', '--near-cut'].includes(option)), 'Optional flag: --trace or --near-cut');
assert(['chromium', 'webkit'].includes(engine) && output, 'Use chromium|webkit WEB PAIR NEW_OUTPUT');
const truth = JSON.parse(readFileSync(resolve(pair, 'ground-truth.json')));
const file = name => resolve(output, name);
mkdirSync(output);
const a = resolve(pair, 'a.mp4');
const b = resolve(pair, 'b.mp4');
copyFileSync(a, file('b.mp4'));
const server = await preview({ configFile: false, base: '/replay-cut/', appType: 'mpa',
  build: { outDir: resolve(web, 'replay-cut') }, preview: { host: '127.0.0.1', port: 48626, strictPort: true } });
const url = 'http://127.0.0.1:48626/replay-cut/';
const report = { engine, highlights: [], traced: option === '--trace', nearCut: option === '--near-cut' };
const checkpoint = () => writeFileSync(file('journey.json'), JSON.stringify(report, null, 2));
const saved = p => p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('replay-cut:edit:')));
const press = locator => engine === 'webkit' ? locator.tap() : locator.click();
let browser, page;

async function choose(angle, path, resume = false) {
  const button = resume ? page.getByRole('button', { name: `Choose Angle ${angle}`, exact: true })
    : page.locator('#setup button').nth(angle - 1);
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), press(button)]);
  await picker.setFiles(path);
}

async function position(time) {
  await page.fill('#timeline', String(time));
  await page.waitForFunction(t => ['#video-a', '#video-b'].every((selector, i) => {
    const v = document.querySelector(selector);
    return v.paused && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - (t + 1 - i)) < 0.003;
  }), time);
}

async function trim(start, end) {
  await page.fill('#range-in', String(start));
  await page.fill('#range-out', String(end));
  await press(page.getByRole('button', { name: 'Apply range', exact: true }));
  await expect(page.locator('#range-duration')).toHaveText('0:03.000 selected');
}

async function interrupt() {
  await position(89);
  await press(page.locator('#play'));
  const reference = page.locator('#video-a');
  await expect.poll(() => reference.evaluate(v => v.currentTime)).toBeGreaterThan(90.2);
  // Model an external pause, not a real iOS lock event.
  const stopped = await reference.evaluate(v => { v.pause(); return v.currentTime; });
  await expect(page.locator('#video-b')).toHaveJSProperty('paused', true);
  await expect.poll(() => page.locator('#video-b').evaluate(v => v.currentTime)).toBeCloseTo(stopped - 1, 2);
  await press(page.locator('#play'));
  await expect.poll(() => reference.evaluate(v => v.currentTime)).toBeGreaterThan(stopped + 0.2);
  await expect(page.locator('#video-b')).toHaveJSProperty('paused', false);
  await press(page.locator('#play'));
  report.interruption = { stopped, resumed: await reference.evaluate(v => v.currentTime) };
}

async function storagePressure() {
  // Exhaust only this fresh browser context's loopback storage. No API mocks.
  const before = await saved(page);
  assert.equal(before.length, 1);
  report.filler = await page.evaluate(() => {
    let count = 0;
    for (let size = 262144; size >= 1; size = Math.floor(size / 2)) {
      try {
        while (count < 128) {
          localStorage.setItem(`pad:${count}`, 'x'.repeat(size));
          count++;
        }
        throw Error('No quota within bounded test budget');
      } catch (error) {
        if (error.name !== 'QuotaExceededError') throw error;
      }
    }
    return count;
  });
  await trim(177, 180);
  const state = page.locator('#save-state');
  await expect(state).toContainText(/Autosave unavailable|history could not be saved/);
  report.quota = await state.innerText();
  if (report.quota.includes('Autosave unavailable')) assert.deepEqual(await saved(page), before);
  await page.evaluate(n => {
    for (let i = 0; i < n; i++) localStorage.removeItem(`pad:${i}`);
  }, report.filler);
  await press(page.getByRole('button', { name: 'Retry save', exact: true }));
  await expect(state).toContainText('Edit saved in this browser.');
  await expect(page.locator('#range-in')).toHaveValue('177.000');
}

async function relink(context) {
  const before = await saved(page);
  await page.close();
  page = await context.newPage();
  await page.goto(url);
  await choose(1, a, true);
  await expect(page.locator('.relink-match').first()).toHaveText('Matched', { timeout: 25000 });
  const first = await page.locator('#video-a').elementHandle();
  // Gate only the wrong decoder's readiness so the second picker can win reliably.
  await page.evaluate(() => {
    const clone = Node.prototype.cloneNode;
    Node.prototype.cloneNode = function (...args) {
      const video = clone.apply(this, args);
      if (video.id === 'video-b') {
        Node.prototype.cloneNode = clone;
        for (const event of ['loadeddata', 'seeked', 'canplay']) video.addEventListener(event, e => {
          window.wrongVideo = video;
          e.stopImmediatePropagation();
        }, true);
      }
      return video;
    };
  });
  await choose(2, file('b.mp4'), true);
  await page.waitForFunction(() => !!window.wrongVideo);
  await expect(page.locator('#status')).toContainText('Checking Angle 2');
  await choose(2, b, true);
  await expect(page.locator('#save-state')).toContainText('Edit restored', { timeout: 25000 });
  assert(await first.evaluate(node => node.isConnected && !window.wrongVideo.hasAttribute('src')));
  assert.deepEqual(await saved(page), before);
  await expect(page.locator('#offset')).toHaveValue('1.000');
  await expect(page.locator('#range-in')).toHaveValue('177.000');
  await press(page.locator('#undo'));
  await expect(page.locator('#range-in')).toHaveValue('88.000');
  await press(page.locator('#redo'));
  await expect(page.locator('#range-in')).toHaveValue('177.000');
  report.relinked = true;
}

async function highlight(start) {
  const samples = [];
  const probe = report.nearCut && start !== 177;
  for (const frame of probe ? [3, 29, 39, 88] : [3, 39, 88]) {
    // Reproduce the exact millisecond slider seek just before the first switch.
    const time = start + (frame === 29 ? 0.967 : frame / 30);
    await position(time);
    const sample = await page.evaluate(async views => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const angle = document.querySelector('.screen').dataset.angle === '0' ? 'a' : 'b';
      const v = document.querySelector(`#video-${angle}`);
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(v, 0, 0);
      const id = views[angle].reduce((n, [x, y]) => 2 * n + Number(ctx.getImageData(x, y, 1, 1).data[0] > 128), 0);
      return { angle, id, clock: v.currentTime, size: [canvas.width, canvas.height] };
    }, { a: truth.views.a.sample_coordinates, b: truth.views.b.sample_coordinates });
    samples.push({ frame, ...sample });
  }
  report.highlights.push({ start, samples });
  checkpoint();
  if (report.traced) await page.evaluate(() => { window.matchTrace.length = 0; });
  await press(page.locator('#export'));
  await expect(page.locator('#download')).toBeVisible({ timeout: 90000 });
  const [download] = await Promise.all([page.waitForEvent('download'), press(page.locator('#download'))]);
  await download.saveAs(file(`${start}.mp4`));
  if (report.traced) {
    report.highlights.at(-1).trace = await page.evaluate(() => window.matchTrace);
    checkpoint();
  }
  console.log('Downloaded', start, samples);
}

try {
  browser = await ({ chromium, webkit })[engine].launch();
  const context = await browser.newContext(engine === 'webkit' ? devices['iPhone 13'] : devices['Desktop Chrome']);
  if (report.traced) {
    const views = Object.fromEntries(Object.entries(truth.views).map(([key, view]) =>
      [key, { display_width: view.display_width, display_height: view.display_height, sample_coordinates: view.sample_coordinates }]));
    await context.addInitScript(traceMatch, views);
  }
  context.setDefaultTimeout(25000);
  page = await context.newPage();
  await page.goto(url);
  await choose(1, a);
  await expect(page.locator('#setup')).toContainText('a.mp4', { timeout: 25000 });
  await choose(2, b);
  await expect(page.locator('#status')).toContainText('Auto-sync supports clips up to 60 seconds', { timeout: 25000 });
  await page.fill('#offset', '1');
  await page.locator('#offset').press('Tab');
  await expect(page.locator('#offset')).toHaveValue('1.000');
  await press(page.locator('#record'));
  for (const start of [0, 88, 177]) {
    for (const [time, angle] of [[start + 1, 1], [start + 2.8, 0]]) {
      await position(time);
      await press(page.locator(`.angle[data-index="${angle}"] .cut`));
    }
  }
  await press(page.locator('#record'));
  await expect(page.locator('#cut-count')).toHaveText('6 switches');
  await interrupt();
  for (const start of [0, 88]) {
    await trim(start, start + 3);
    await highlight(start);
  }
  await storagePressure();
  await relink(context);
  await highlight(177);
} catch (error) {
  if (page && !page.isClosed()) console.error(await page.locator('#status, #save-state, #export-status').allTextContents());
  throw error;
} finally {
  checkpoint();
  await browser?.close();
  await server.close();
}
