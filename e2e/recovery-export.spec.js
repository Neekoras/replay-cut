import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-threads', '1', ...args]);

function makePair(info, audio, portrait) {
  mkdirSync(info.outputDir, { recursive: true });
  return [24, 50].map((fps, i) => {
    const path = info.outputPath(`camera-${fps}.mp4`);
    // The same flashes at Angle 1 seconds 2 and 3, one second earlier on Angle 2.
    const pulse = `between(mod(t,1),0,0.09)*between(t,${2 - i},${3.1 - i})`;
    const tone = i ? 'sin(2*PI*1100*t)' : 'if(lt(t,2.25),sin(2*PI*400*t),sin(2*PI*800*t))';
    ffmpeg(['-f', 'lavfi', '-i', `color=${i ? 'blue' : 'red'}:s=320x180:r=${fps}:d=5`,
      ...(audio ? ['-f', 'lavfi', '-i', `aevalsrc='0.08*${tone}':s=48000:d=5`, '-c:a', 'aac'] : []),
      '-vf', `drawbox=color=white:t=fill:enable='${pulse}'${portrait && i ? ',transpose=clock' : ''}`,
      '-c:v', 'libx264', '-threads', '1', path]);
    return path;
  });
}

function verifyMovie(path, audio, portrait) {
  const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path])).streams;
  const video = streams.find(stream => stream.codec_type === 'video');
  expect(video.codec_name).toBe('h264');
  expect(Number(video.duration)).toBeCloseTo(2, 3);
  const times = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', path])).frames;
  expect(times).toHaveLength(60);
  times.forEach((frame, i) => expect(Number(frame.best_effort_timestamp_time)).toBeCloseTo(i / 30, 4));
  if (portrait) {
    // A 9:16 image occupies the middle 10 of 32 columns in a 16:9 export.
    const strip = ffmpeg(['-i', path, '-vf', 'scale=32:1:flags=area', '-vsync', '0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    for (let frame = 30; frame < 60; frame++) {
      const blue = column => strip[(frame * 32 + column) * 3 + 2];
      expect(Math.max(blue(9), blue(22)), `side bars at ${frame}`).toBeLessThan(20);
      expect(Math.min(blue(12), blue(19)), `portrait width at ${frame}`).toBeGreaterThan(200);
    }
  }
  const rgb = ffmpeg(['-i', path, '-vf', 'crop=iw/4:ih,scale=1:1', '-vsync', '0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  const frames = Array.from({ length: rgb.length / 3 }, (_, i) =>
    rgb[3 * i + 1] > 210 ? 'W' : rgb[3 * i] > rgb[3 * i + 2] ? 'A' : 'B');
  // At 24 fps a 90 ms marker spans 3 source frames; at 50 fps it spans 5.
  expect(frames.join('')).toBe('A'.repeat(15) + 'WWWW' + 'A'.repeat(11) + 'B'.repeat(15) + 'WWW' + 'B'.repeat(12));
  expect(streams.filter(stream => stream.codec_type === 'audio').map(s => s.codec_name)).toEqual(audio ? ['aac'] : []);
  if (!audio) return;
  const pcm = ffmpeg(['-i', path, '-ar', '48000', '-ac', '1', '-f', 'f32le', '-']);
  expect(pcm.length / 4).toBeGreaterThanOrEqual(96000);
  // Trim starts at Angle 1 time 1.5. Its tone changes 750 ms later and must continue across the camera cut.
  function amplitude(start, hz) {
    let x = 0, y = 0;
    for (let i = start; i < start + 480; i++) {
      const phase = 2 * Math.PI * hz * i / 48000;
      x += Math.cos(phase) * pcm.readFloatLE(4 * i);
      y += Math.sin(phase) * pcm.readFloatLE(4 * i);
    }
    return Math.hypot(x, y) / 240;
  }
  for (let start = 0; start < 96000; start += 480) {
    const hz = start < 36000 ? 400 : 800;
    expect(amplitude(start, hz), `${hz} Hz at ${start / 48} ms`).toBeGreaterThan(0.04);
    expect(amplitude(start, 1100), `Angle 2 audio at ${start / 48} ms`).toBeLessThan(0.02);
  }
}

async function rapidRelink(page, files, info, isMobile, browserName) {
  const wrong = info.outputPath('wrong', 'camera-50.mp4');
  mkdirSync(info.outputPath('wrong'));
  copyFileSync(files[0], wrong);
  await page.goto('./');
  const saved = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('replay-cut:edit:')));
  const before = await saved();
  expect(before).toHaveLength(1);
  async function pick(angle, path) {
    const button = page.getByRole('button', { name: `Choose Angle ${angle}`, exact: true });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), isMobile ? button.tap() : button.click()]);
    await chooser.setFiles(path);
  }
  await pick(1, files[0]);
  await expect(page.locator('.relink-match').first()).toHaveText('Matched');
  const first = await page.locator('#video-a').elementHandle();
  // Gate only the wrong decoder's readiness notifications, after actual native
  // load. WebKit still starts its metadata seek. Do not slow down the retry.
  await page.evaluate(() => {
    const clone = Node.prototype.cloneNode;
    Node.prototype.cloneNode = function (...args) {
      const node = clone.apply(this, args);
      if (node.id === 'video-b') {
        Node.prototype.cloneNode = clone;
        window.wrongDecoder = node;
        for (const type of ['loadeddata', 'canplay', 'seeked']) {
          node.addEventListener(type, event => {
            window.wrongURL = node.src;
            if (type === 'seeked') window.wrongSeek = true;
            event.stopImmediatePropagation();
          }, { capture: true });
        }
      }
      return node;
    };
  });
  await pick(2, wrong);
  await page.waitForFunction(webkit => window.wrongURL && (!webkit || window.wrongSeek), browserName === 'webkit');
  await expect(page.locator('#status')).toContainText('Checking Angle 2');
  await pick(2, files[1]);
  await expect(page.locator('#save-state')).toContainText('Edit restored', { timeout: 15000 });
  expect(await first.evaluate(node => node === document.querySelector('#video-a'))).toBe(true);
  expect(await page.evaluate(async () => {
    const old = window.wrongDecoder;
    old.dispatchEvent(new Event('error'));
    return !old.hasAttribute('src') && old !== document.querySelector('#video-b') &&
      await fetch(window.wrongURL).then(() => false, () => true);
  })).toBe(true);
  await expect(page.locator('#relink')).toBeHidden();
  expect(await saved()).toEqual(before);
  await expect(page.locator('#redo')).toBeEnabled();
  await page.click('#redo');
  await expect(page.locator('#range-out')).toHaveValue('3.000');
  await page.click('#undo');
  await expect(page.locator('#range-out')).toHaveValue('2.500');
}

for (const { audio, rapid } of [{ audio: true }, { audio: false }, { audio: true, rapid: true }]) {
  test(`${rapid ? 'rapid relink of' : 'reopened'} 24/50 fps edit exports ${audio ? 'timed Angle 1 audio' : 'silent video'} with the saved trim and cut`, async ({ page, context, browserName, isMobile }, info) => {
    test.skip(browserName === 'firefox', 'Requires H.264 export');
    test.setTimeout(100000);
    const files = makePair(info, audio, rapid);
    const press = (target, selector) => isMobile ? target.tap(selector) : target.click(selector);
    async function load(target) {
      await target.goto('./');
      for (const [i, file] of files.entries()) {
        const [chooser] = await Promise.all([target.waitForEvent('filechooser'), press(target, `#setup button:nth-of-type(${i + 1})`)]);
        await chooser.setFiles(file);
        if (!i) await expect(target.locator('#setup')).toContainText('camera-24.mp4', { timeout: 15000 });
      }
    }
    await load(page);
    await expect(page.locator('#status')).toContainText('Align visually', { timeout: 20000 });
    await press(page, isMobile ? '#quick-align' : '#align-visually');
    for (const [i, time] of ['2.040', '1.040'].entries()) {
      const input = page.getByLabel(`Angle ${i + 1} sample time in seconds`);
      await input.fill(time);
      await input.press('Enter');
    }
    await press(page, '#apply-alignment');
    await press(page, '#record');
    await page.fill('#timeline', '1.5');
    await press(page, '.angle[data-index="1"] .cut');
    await press(page, '#record');
    await page.fill('#range-in', '0.5');
    await page.fill('#range-out', '2.5');
    await page.getByRole('button', { name: 'Apply range', exact: true }).click();
    await expect(page.locator('#range-duration')).toHaveText('0:02.000 selected');
    if (rapid) {
      await page.fill('#range-out', '3');
      await page.getByRole('button', { name: 'Apply range', exact: true }).click();
      await press(page, '#undo');
      await expect(page.locator('#range-out')).toHaveValue('2.500');
    }
    await page.close();
    const resumed = await context.newPage();
    if (rapid) await rapidRelink(resumed, files, info, isMobile, browserName);
    else await load(resumed);
    await expect(resumed.locator('#status')).toContainText('Saved alignment restored', { timeout: 15000 });
    await expect(resumed.locator('#offset')).toHaveValue('1.000');
    await expect(resumed.locator('#range-duration')).toHaveText('0:02.000 selected');
    await press(resumed, '#export');
    await expect(resumed.locator('#download')).toBeVisible({ timeout: 45000 });
    const [download] = await Promise.all([resumed.waitForEvent('download'), press(resumed, '#download')]);
    const path = info.outputPath('restored.mp4');
    await download.saveAs(path);
    verifyMovie(path, audio, rapid);
    await expect(resumed.locator('#undo')).toBeEnabled();
    await press(resumed, '#undo');
    await expect(resumed.locator('#range-in')).toHaveValue('0.000');
    await expect(resumed.locator('#range-out')).toHaveValue('4.000');
    await press(resumed, '#redo');
    await expect(resumed.locator('#range-duration')).toHaveText('0:02.000 selected');
  });
}
