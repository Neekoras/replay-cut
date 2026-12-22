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

test('a second percentage digit does not move the export status to another row', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium MP4 export target');
  await page.setViewportSize({ width: 366, height: 667 });
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.evaluate(() => {
    const status = document.querySelector('#export-status');
    const bar = document.querySelector('#render-progress');
    const button = document.querySelector('#export');
    window.renderRows = {};
    const observer = new MutationObserver(() => {
      if (bar.hidden) return;
      const digits = String(bar.value).length;
      window.renderRows[digits] = status.offsetTop - button.offsetTop;
      if (digits === 2) observer.disconnect();
    });
    observer.observe(status, { childList: true });
  });
  await page.click('#export');
  await page.waitForFunction(() => 2 in window.renderRows);
  const rows = await page.evaluate(() => window.renderRows);
  expect(rows[1]).toBe(rows[2]);
  await page.click('#export');
  await expect(page.locator('#export-status')).toHaveText('Export canceled.');
});

test('a phone shows the saved starting angle and progress next to cancel', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium MP4 export target');
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  await page.click('#demo');
  await expect(page.getByRole('status')).toContainText('Audio matched.');
  await page.keyboard.press('2');
  await expect(page.locator('#export-summary')).toContainText('Starts on Angle 1');
  await page.click('#record');
  await seek(page, 1);
  await page.keyboard.press('2');
  await page.click('#record');
  await page.fill('#range-in', '1');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#export-summary')).toContainText('Starts on Angle 2');
  await page.locator('#export').evaluate(button => button.scrollIntoView({ block: 'center' }));
  await page.click('#export');
  await expect(page.getByRole('progressbar', { name: 'Rendering MP4' })).toBeInViewport();
  await expect(page.locator('#export-status')).toBeInViewport();
  await expect(page.locator('#export-status')).toHaveText(/Rendering MP4… [1-9]\d%/);
  const centers = await page.locator('#export, #render-progress, #export-status').evaluateAll(elements =>
    elements.map(el => {
      const box = el.getBoundingClientRect();
      return box.top + box.height / 2;
    }));
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
  const progress = await page.getByRole('progressbar').evaluate(bar => ({
    value: bar.value, max: bar.max, text: document.querySelector('#export-status').textContent,
  }));
  expect(progress.max).toBe(100);
  expect(progress.text).toBe(`Rendering MP4… ${progress.value}%`);
  await expect(page.locator('#export')).toHaveAccessibleDescription('');
  await expect(page.locator('#sync')).toBeDisabled();
  await expect(page.locator('#offset')).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(page.locator('#export-status')).toHaveText('Export canceled.');
  await expect(page.locator('#export')).toHaveAccessibleDescription(/Starts on Angle 2/);
  await expect(page.getByRole('progressbar')).toBeHidden();
  await expect(page.locator('#sync')).toBeEnabled();
  await expect(page.locator('#offset')).toBeEnabled();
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

test('edits a saved switch within its neighbors and undoes a deletion', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByRole('status')).toContainText('Audio matched.');
  await page.getByRole('button', { name: 'Record cuts' }).click();
  await seek(page, 1);
  await page.keyboard.press('2');
  await seek(page, 3);
  await page.keyboard.press('1');
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: '0:01.0 · Angle 2' }).click();
  const time = page.getByLabel('Cut time (s)');
  await time.fill('3');
  await page.getByRole('button', { name: 'Save cut' }).click();
  await expect(page.getByRole('button', { name: '0:01.0 · Angle 2' })).toBeVisible();
  await time.fill('2.250');
  await page.getByRole('button', { name: 'Save cut' }).click();
  await expect(time).toHaveValue('2.250');
  await seek(page, 2);
  await expect(page.getByRole('button', { name: /Angle 1 Stage view/ })).toHaveAttribute('aria-pressed', 'true');
  await seek(page, 2.5);
  await expect(page.getByRole('button', { name: /Angle 2 Crowd view/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Delete cut' }).click();
  await expect(page.getByRole('list', { name: 'Saved camera switches' })).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('list', { name: 'Saved camera switches' }).getByRole('button')).toHaveCount(2);
  await page.getByRole('button', { name: '0:02.250 · Angle 2' }).click();
  await page.getByLabel('Camera', { exact: true }).selectOption('0');
  await page.getByRole('button', { name: 'Save cut' }).click();
  await expect(page.getByRole('list', { name: 'Saved camera switches' })).toBeHidden();
});

test('marks a range, steps the playhead, and previews only the selected seconds', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByText(/Audio matched/)).toBeVisible({ timeout: 15_000 });
  const button = name => page.getByRole('button', { name, exact: true });
  const position = () => page.locator('#video-a').evaluate(video => video.currentTime);
  await seek(page, 1);
  const before = await position();
  await button('Next replay frame').click();
  expect(await position() - before).toBeCloseTo(1 / 30, 3);
  await page.keyboard.press('ArrowLeft');
  expect(await position()).toBeCloseTo(before, 3);
  await page.keyboard.press('i');
  await seek(page, 2);
  await button('Mark Out').click();
  await expect(page.getByText('0:01.000 selected')).toBeVisible();

  await page.getByLabel('In (s)', { exact: true }).fill('3');
  await button('Apply range').click();
  await expect(page.getByText(/at least one replay frame apart/)).toBeVisible();
  await expect(page.getByText('0:01.000 selected')).toBeVisible();
  await button('Play range').click();
  await expect(button('Pause')).toBeVisible();
  await expect(button('Play')).toBeVisible();
  await expect(page.locator('#timeline')).toHaveValue('2');

  await button('Reset range').click();
  await expect(page.getByLabel('In (s)', { exact: true })).toHaveValue('0.000');
  await button('Undo').click();
  await expect(page.getByLabel('In (s)', { exact: true })).toHaveValue('1.000');

  await seek(page, 1);
  await button('Next replay frame').click();
  await page.keyboard.press('o');
  await expect(page.getByText('0:00.033 selected')).toBeVisible();
  await button('Apply range').click();
  await expect(page.getByText(/at least one replay frame apart/)).toBeHidden();
});

test('drags timing controls and loops a slow-motion section', async ({ page }) => {
  await page.goto('/');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Load demo').click();
  await expect(page.getByText(/Audio matched/)).toBeVisible({ timeout: 15_000 });
  await button('Record cuts').click();
  await seek(page, 3);
  await page.locator('.angle[data-index="1"] button').click();
  await button('Stop recording').click();
  const marker = page.getByRole('button', { name: 'Angle 2 cut: 0:03.000', exact: true });
  const inHandle = button('Move In point');
  const drag = async (handle, track, seconds) => {
    await handle.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await handle.boundingBox();
    const { width: trackWidth } = await page.locator(track).boundingBox();
    const timelineDuration = Number(await page.locator('#timeline').getAttribute('max'));
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + trackWidth * seconds / timelineDuration, y + height / 2, { steps: 5 });
    await page.mouse.up();
  };
  await drag(marker, '#cut-track', -1);
  const cutTime = page.getByLabel('Cut time (s)');
  await expect(cutTime).toBeVisible();
  expect(Number(await cutTime.inputValue())).toBeCloseTo(2, 1);
  await button('Undo').click();
  await expect(marker).toBeVisible();
  await drag(inHandle, '#range-track', 2);
  expect(Number(await page.getByLabel('In (s)').inputValue())).toBeCloseTo(2, 1);
  const outHandle = button('Move Out point');
  await outHandle.press('ArrowLeft');
  const end = Number(await page.locator('#timeline').getAttribute('max'));
  expect(Number(await page.getByLabel('Out (s)').inputValue())).toBeCloseTo(end - 1 / 30, 2);
  await page.getByLabel('In (s)').fill('2');
  await page.getByLabel('Out (s)').fill('3');
  await button('Apply range').click();
  await button('Use In and Out').click();
  await button('Apply slow motion').click();
  await expect(page.getByText('0:01.000 selected · 0:02.000 output')).toBeVisible();

  const loop = button('Loop range');
  await loop.click();
  const video = page.locator('#video-a');
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => video.evaluate(video => video.playbackRate)).toBe(0.5);
  const position = async () => Number(await page.locator('#timeline').inputValue());
  await expect.poll(position, { intervals: [50] }).toBeGreaterThan(2.65);
  await expect.poll(position, { intervals: [50] }).toBeLessThan(2.35);
  await loop.click();
  await expect(button('Play')).toBeVisible();
  await button('Remove slow motion').click();
  await expect(page.getByText('0:01.000 selected', { exact: true })).toBeVisible();
  await button('Undo').click();
  await expect(page.getByText('0:01.000 selected · 0:02.000 output')).toBeVisible();
});

test('downloads an MP4 with the saved angles and uninterrupted Angle 1 audio', async ({ page, browserName }, testInfo) => {
  test.setTimeout(120_000);
  // Linux WebKit can encode H.264, but native H.264 seeks on local files fail
  // on some builds. VP8 lets the same test exercise its AAC export path.
  const useWebm = browserName === 'webkit';
  const fixtures = ['red', 'blue'].map((color, index) => {
    const path = testInfo.outputPath(`angle-${index + 1}.${useWebm ? 'webm' : 'mp4'}`);
    mkdirSync(dirname(path), { recursive: true });
    ffmpeg(['-f', 'lavfi', '-i', `color=${color}:s=320x180:r=30`, '-f', 'lavfi', '-i',
      `sine=frequency=${index ? 880 : 440}:sample_rate=48000`, '-t', '4',
      '-c:v', useWebm ? 'libvpx' : 'libx264', '-c:a', useWebm ? 'libopus' : 'aac', path]);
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
  await seek(page, 1.2);
  await page.keyboard.press('2');
  await seek(page, 2.5);
  await page.keyboard.press('1');
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: '0:01.2 · Angle 2' }).click();
  await page.getByLabel('Cut time (s)').fill('1.500');
  await page.getByRole('button', { name: 'Save cut' }).click();
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('status', { name: 'Export status' })).toHaveText('MP4 ready to download.', { timeout: 45_000 });

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download MP4' }).click()]);
  const movie = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(movie);

  const { format, streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', movie]));
  expect(streams.map(stream => stream.codec_name)).toEqual(['h264', 'aac']);
  expect(Number(format.duration)).toBeCloseTo(3.5, 1);
  const { packets } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-show_packets', '-show_entries', 'packet=pts', '-of', 'json', movie,
  ]));
  expect(packets.length).toBeGreaterThan(100);
  expect(packets.slice(1).every(({ pts }, index) => pts > packets[index].pts)).toBe(true);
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

  await page.getByRole('button', { name: '0:01.5 · Angle 2' }).click();
  await page.getByRole('button', { name: 'Move saved cut one frame later' }).click();
  await expect(page.getByLabel('Cut time (s)')).toHaveValue('1.533');
  await page.getByRole('button', { name: 'Move saved cut one frame earlier' }).click();
  await expect(page.getByLabel('Cut time (s)')).toHaveValue('1.500');
  await page.getByLabel('In (s)', { exact: true }).fill('1.75');
  await page.getByLabel('Out (s)', { exact: true }).fill('2.75');
  await page.getByRole('button', { name: 'Apply range' }).click();
  await page.getByLabel('Start (s)', { exact: true }).fill('1.5');
  await page.getByLabel('End (s)', { exact: true }).fill('2.25');
  await page.getByRole('button', { name: 'Apply slow motion' }).click();
  await expect(page.getByRole('link', { name: 'Download MP4' })).toBeHidden();
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByText('MP4 ready to download.')).toBeVisible({ timeout: 45_000 });
  const [trimmedDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download MP4' }).click()]);
  const trimmed = testInfo.outputPath('trimmed.mp4');
  await trimmedDownload.saveAs(trimmed);
  const slowed = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', trimmed]));
  expect(Number(slowed.streams[0].duration)).toBeCloseTo(1.5, 3);
  // AAC can pad its final 1024-sample packet.
  expect(Math.abs(Number(slowed.streams[1].duration) - 1.5)).toBeLessThan(1024 / 48_000);
  for (const [timestamp, angle] of [['0', 1], ['1.2', 1], ['1.27', 0]]) {
    const [r, , b] = ffmpeg(['-ss', timestamp, '-i', trimmed, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    expect(angle ? b - r : r - b).toBeGreaterThan(150);
  }
  const slowedAudio = ffmpeg(['-i', trimmed, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
  for (const [start, expected] of [[0.25, 44], [1.1, 88]]) {
    let crossings = 0;
    for (let sample = start * 8000; sample < start * 8000 + 1600; sample++) {
      if (slowedAudio.readInt16LE(sample * 2) > 0 && slowedAudio.readInt16LE((sample - 1) * 2) <= 0) crossings++;
    }
    expect(Math.abs(crossings - expected)).toBeLessThan(3);
  }
});
