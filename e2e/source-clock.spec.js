import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', ...args]);
let ordinary;
let delayed;
let skewed;
let zeroOrigin;
let edited;
let editedTail;
let tinySkew;
let lateVideo;

function shortenEditList(source, destination, lengthMs = 1000) {
  const data = readFileSync(source);
  function children(start, end) {
    const boxes = [];
    for (let position = start; position < end;) {
      const size = data.readUInt32BE(position);
      if (size < 8 || position + size > end) throw new Error('Unexpected fixture box size.');
      boxes.push({ type: data.toString('ascii', position + 4, position + 8), start: position + 8, end: position + size });
      position += size;
    }
    return boxes;
  }
  const movie = children(0, data.length).find(box => box.type === 'moov');
  const parts = children(movie.start, movie.end);
  const header = parts.find(box => box.type === 'mvhd').start;
  expect(data[header]).toBe(0);
  expect(data.readUInt32BE(header + 12)).toBe(1000);
  let movieDuration = 0;
  for (const track of parts.filter(box => box.type === 'trak')) {
    const trackParts = children(track.start, track.end);
    const edits = trackParts.find(box => box.type === 'edts');
    const list = children(edits.start, edits.end).find(box => box.type === 'elst').start;
    expect(data[list]).toBe(0);
    expect(data.readUInt32BE(list + 4)).toBe(2);
    expect(data.readInt32BE(list + 12)).toBe(-1);
    const duration = data.readUInt32BE(list + 8) + lengthMs;
    data.writeUInt32BE(lengthMs, list + 20);
    data.writeUInt32BE(duration, trackParts.find(box => box.type === 'tkhd').start + 20);
    movieDuration = Math.max(movieDuration, duration);
  }
  data.writeUInt32BE(movieDuration, header + 16);
  writeFileSync(destination, data);
}

test.beforeAll(({}, testInfo) => {
  const directory = testInfo.outputPath('clips');
  mkdirSync(directory, { recursive: true });
  ordinary = join(directory, 'ordinary.mp4');
  delayed = join(directory, 'delayed.mp4');
  skewed = join(directory, 'skewed.mp4');
  zeroOrigin = join(directory, 'zero-origin.mp4');
  edited = join(directory, 'shortened-edit.mp4');
  editedTail = join(directory, 'half-millisecond-tail-edit.mp4');
  tinySkew = join(directory, 'tiny-audio-gap.mp4');
  lateVideo = join(directory, 'late-video.mp4');
  const colors = "drawbox=c=lime:t=fill:enable='between(t,0.2,0.54)',drawbox=c=blue:t=fill:enable='gte(t,0.55)'";
  const tones = [
    [440, 0.05, 0.42], [150, 0.67, 0.91], [900, 1.15, 1.38], [230, 1.61, 1.96],
    [1110, 2.23, 2.33], [600, 2.59, 2.87], [333, 3.23, 3.52],
  ].map(([frequency, start, end]) => `sin(2*PI*${frequency}*t)*between(t,${start},${end})`).join('+');
  ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=160x90:r=30:d=4', '-f', 'lavfi', '-i',
    `aevalsrc='0.2*(${tones})':s=48000:d=4`, '-vf', colors,
    '-c:v', 'libx264', '-threads', '1', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p', '-c:a', 'aac', ordinary]);
  ffmpeg(['-i', ordinary, '-c', 'copy', '-output_ts_offset', '1.5', delayed]);
  ffmpeg(['-i', ordinary, '-itsoffset', '0.5', '-i', ordinary, '-map', '0:v', '-map', '1:a',
    '-c', 'copy', '-output_ts_offset', '2', skewed]);
  ffmpeg(['-i', ordinary, '-itsoffset', '0.5', '-i', ordinary, '-map', '0:v', '-map', '1:a',
    '-c', 'copy', zeroOrigin]);
  ffmpeg(['-i', ordinary, '-itsoffset', '0.025', '-i', ordinary, '-map', '0:v', '-map', '1:a',
    '-c', 'copy', tinySkew]);
  ffmpeg(['-i', ordinary, '-itsoffset', '0.5', '-i', ordinary, '-map', '1:v', '-map', '0:a',
    '-c', 'copy', lateVideo]);
  shortenEditList(delayed, edited);
  const tail = join(directory, 'half-millisecond-tail.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=16x16:r=2000', '-frames:v', '5', '-c:v', 'libx264',
    '-threads', '1', '-profile:v', 'baseline', '-output_ts_offset', '1.5', tail]);
  shortenEditList(tail, editedTail, 2);
});

const choose = (page, angle, clip) => page.getByLabel(`Choose clip for angle ${angle}`).setInputFiles(clip);
const name = (page, angle) => page.locator(`.angle[data-index="${angle - 1}"] .clip-name`);

async function seekAndCheckFrame(page, time, channel) {
  await page.locator('#timeline').evaluate((slider, position) => {
    slider.value = position;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, time);
  await expect.poll(() => page.locator('#video-a').evaluate(video => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, 1, 1);
    const rgb = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    const color = rgb.findIndex((value, index) => value > 150 && rgb.every((other, i) => i === index || other < 75));
    return { time: video.currentTime, seeking: video.seeking, color };
  })).toEqual({ time: expect.closeTo(time, 2), seeking: false, color: channel });
}

async function exportFirstSecond(page, testInfo) {
  await page.locator('#range-in').fill('0');
  await page.locator('#range-out').fill('1');
  await page.getByRole('button', { name: 'Apply range' }).click();
  await page.getByRole('button', { name: 'Export MP4' }).click();
  const link = page.getByRole('link', { name: 'Download MP4' });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const movie = testInfo.outputPath('replay.mp4');
  await download.saveAs(movie);
  return movie;
}

function peakBetween(audio, start, end) {
  let peak = 0;
  for (let sample = start * 8000; sample < end * 8000; sample++) {
    peak = Math.max(peak, Math.abs(audio.readInt16LE(sample * 2)));
  }
  return peak;
}

test('normalizes a positive origin while keeping ordinary MP4s and matching early picture and sound', async ({ page, browserName }, testInfo) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.evaluate(() => {
    window.clipUrls = [];
    const create = URL.createObjectURL;
    URL.createObjectURL = file => {
      const url = create(file);
      window.clipUrls.push({ name: file.name, url, size: file.size });
      return url;
    };
  });
  await choose(page, 1, delayed);
  await choose(page, 2, ordinary);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  const offset = page.locator('#offset');
  expect(Math.abs(Number(await offset.inputValue()))).toBeLessThanOrEqual(0.03);
  await offset.fill('0');
  await offset.press('Tab');

  await seekAndCheckFrame(page, 0.25, 1);
  await seekAndCheckFrame(page, 0.75, 2);
  await expect(name(page, 1)).toHaveText('delayed.mp4');
  const urls = await page.evaluate(async () => {
    const canRead = url => fetch(url).then(response => response.ok, () => false);
    const delayed = window.clipUrls.filter(clip => clip.name === 'delayed.mp4');
    return {
      delayed: await Promise.all(delayed.map(({ url }) => canRead(url))),
      ordinary: window.clipUrls.filter(clip => clip.name === 'ordinary.mp4'),
      active: document.querySelector('#video-b').currentSrc,
    };
  });
  expect(urls.delayed).toEqual([false, true]);
  expect(urls.ordinary).toHaveLength(1);
  expect(urls.ordinary[0]).toMatchObject({ url: urls.active, size: statSync(ordinary).size });

  if (browserName === 'chromium') {
    const movie = await exportFirstSecond(page, testInfo);
    for (const [time, channel] of [['0.25', 1], ['0.75', 2]]) {
      const rgb = ffmpeg(['-ss', time, '-i', movie, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
      expect(rgb[channel]).toBeGreaterThan(150);
      expect([...rgb].filter((_, index) => index !== channel).every(value => value < 75)).toBe(true);
    }
    const audio = ffmpeg(['-i', movie, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
    expect(peakBetween(audio, 0.12, 0.35)).toBeGreaterThan(3000);
  }
});

test('leaves intentional audio lag intact when removing a common lead-in', async ({ page, browserName }, testInfo) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await choose(page, 2, ordinary);
  if (browserName === 'webkit' && process.platform === 'linux') {
    // This engine clamps seeks before the first audio PTS, even though the video starts at zero.
    await choose(page, 1, ordinary);
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
    await page.locator('#range-in').fill('0.5');
    await page.locator('#range-out').fill('1.5');
    await page.getByRole('button', { name: 'Apply range' }).click();
    for (const clip of [skewed, zeroOrigin, tinySkew, lateVideo]) {
      await choose(page, 1, clip);
      await expect(page.locator('#status')).toContainText('could not prepare the clip\'s timeline', { timeout: 15_000 });
      await expect(page.locator('#status')).toContainText('Your current clip was kept.');
      await expect(name(page, 1)).toHaveText('ordinary.mp4');
      await expect(page.locator('#range-in')).toHaveValue('0.500');
      await expect(page.locator('#range-out')).toHaveValue('1.500');
      await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
    }
    await seekAndCheckFrame(page, 0.25, 1);
    return;
  }
  await choose(page, 1, skewed);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  const offset = page.locator('#offset');
  expect(Number(await offset.inputValue())).toBeCloseTo(0.5, 2);
  await offset.fill('0');
  await offset.press('Tab');
  await seekAndCheckFrame(page, 0.25, 1);
  if (browserName === 'chromium') {
    const movie = await exportFirstSecond(page, testInfo);
    const audio = ffmpeg(['-i', movie, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
    expect(peakBetween(audio, 0.1, 0.4)).toBeLessThan(128);
    expect(peakBetween(audio, 0.62, 0.85)).toBeGreaterThan(3000);
  }
  page.once('dialog', dialog => dialog.accept());
  await choose(page, 1, zeroOrigin);
  await expect(name(page, 1)).toHaveText('zero-origin.mp4');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  expect(Number(await offset.inputValue())).toBeCloseTo(0.5, 2);
  await offset.fill('0');
  await offset.press('Tab');
  await seekAndCheckFrame(page, 0.25, 1);
});

test('rejects a remux that would restore footage outside an original MP4 edit', async ({ page }) => {
  await page.goto('/');
  await choose(page, 1, ordinary);
  await choose(page, 2, ordinary);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  const src = await page.locator('#video-a').getAttribute('src');
  for (const [clip, expectedFrames] of [[edited, 30], [editedTail, 4]]) {
    const frames = ffmpeg(['-i', clip, '-an', '-fps_mode', 'passthrough', '-f', 'framemd5', '-'])
      .toString().split('\n').filter(line => /^0,/.test(line));
    expect(frames).toHaveLength(expectedFrames);
    await choose(page, 1, clip);
    await expect(page.locator('#status')).toContainText('could not prepare the clip\'s timeline');
    await expect(page.locator('#video-a')).toHaveAttribute('src', src);
  }
});

test('supersedes a clip while its clock is being inspected and releases its URL', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await choose(page, 1, ordinary);
  await choose(page, 2, ordinary);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  await page.locator('#range-in').fill('0.5');
  await page.locator('#range-out').fill('1.5');
  await page.getByRole('button', { name: 'Apply range' }).click();
  await page.evaluate(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = file => {
      const url = create(file);
      if (file.name === 'delayed.mp4') window.delayedUrl = url;
      return url;
    };
    const slice = Blob.prototype.slice;
    const read = Blob.prototype.arrayBuffer;
    const gate = new Promise(resolve => { window.resumeClockRead = resolve; });
    Blob.prototype.slice = function (...args) {
      const part = slice.apply(this, args);
      if (this.name === 'delayed.mp4') {
        part.arrayBuffer = async () => {
          window.clockReadStarted = true;
          await gate;
          const bytes = await read.call(part);
          window.clockReadFinished = true;
          return bytes;
        };
        part.stream = () => new ReadableStream({
          async pull(controller) {
            controller.enqueue(new Uint8Array(await part.arrayBuffer()));
            controller.close();
          },
        });
      }
      return part;
    };
  });
  await choose(page, 1, delayed);
  await expect.poll(() => page.evaluate(() => window.clockReadStarted)).toBe(true);
  await expect(page.locator('#status')).toHaveText('Checking Angle 1…');
  await expect(name(page, 1)).toHaveText('ordinary.mp4');
  await expect(page.locator('#range-in')).toHaveValue('0.500');
  await expect(page.locator('#range-out')).toHaveValue('1.500');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  page.once('dialog', dialog => dialog.accept());
  await choose(page, 1, { name: 'latest.mp4', mimeType: 'video/mp4', buffer: readFileSync(delayed) });
  await expect(name(page, 1)).toHaveText('latest.mp4', { timeout: 15_000 });
  await page.evaluate(() => window.resumeClockRead());
  await expect.poll(() => page.evaluate(() => window.clockReadFinished)).toBe(true);
  await expect(name(page, 1)).toHaveText('latest.mp4');
  expect(await page.evaluate(() => fetch(window.delayedUrl).then(() => false, () => true))).toBe(true);
  await expect(page.locator('#status')).not.toContainText('could not');
});
