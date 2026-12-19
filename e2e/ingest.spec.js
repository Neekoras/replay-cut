import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const invalid = { name: 'bad.mp4', mimeType: 'video/mp4', buffer: Buffer.from('invalid') };
let stage;
let crowd;

test.beforeAll(({}, testInfo) => {
  const directory = testInfo.outputPath('clips');
  mkdirSync(directory, { recursive: true });
  // The small baseline-profile clips avoid mobile WebKit's decoder error on blob seeks.
  [stage, crowd] = ['camera-a.mp4', 'camera-b.mp4'].map(name => {
    const path = join(directory, name);
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', `public/demo/${name}`, '-t', '8',
      '-vf', 'scale=320:-2', '-c:v', 'libx264', '-preset', 'fast', '-profile:v', 'baseline',
      '-crf', '24', '-pix_fmt', 'yuv420p', '-threads', '1', '-c:a', 'copy', '-movflags', '+faststart', path]);
    return path;
  });
});

async function seek(page, position) {
  await page.locator('#timeline').evaluate((slider, value) => {
    slider.value = value;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, position);
}

async function loadDemo(page) {
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
}

test('keeps the selected replay and its downloadable MP4 when a replacement fails', async ({ page, browserName }, testInfo) => {
  test.setTimeout(60_000);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await loadDemo(page);
  await button('Record cuts').click();
  await seek(page, 1);
  await page.locator('.angle[data-index="1"] .cut').click();
  await button('Stop recording').click();
  await page.locator('#range-in').fill('0.5');
  await page.locator('#range-out').fill('1.5');
  await button('Apply range').click();
  await button('Use In and Out').click();
  await button('Apply slow motion').click();
  const cut = button('0:01.0 · Angle 2');
  await cut.click();
  const downloadLink = page.getByRole('link', { name: 'Download MP4' });
  let href;
  if (browserName === 'chromium') {
    await button('Export MP4').click();
    await expect(downloadLink).toBeVisible({ timeout: 20_000 });
    href = await downloadLink.getAttribute('href');
  }

  const offset = await page.locator('#offset').inputValue();
  const mediaState = () => page.locator('.screen video').evaluateAll(videos =>
    videos.map(video => ({ url: video.currentSrc, time: video.currentTime })));
  const before = await mediaState();
  await page.getByLabel('Choose clip for angle 2').setInputFiles(invalid);
  await expect(page.locator('#status')).toContainText('Angle 2 could not play');
  await expect(cut).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#status')).toContainText('Try an H.264 MP4');
  await expect(page.locator('#offset')).toHaveValue(offset);
  expect(await mediaState()).toEqual(before);
  await expect(page.locator('#range-in')).toHaveValue('0.500');
  await expect(page.locator('#range-out')).toHaveValue('1.500');
  await expect(page.getByText('0:01.000 selected · 0:02.000 output', { exact: true })).toBeVisible();
  await expect(page.locator('.angle[data-index="1"] .clip-name')).toHaveText('Crowd view');
  await expect(button('Undo')).toBeEnabled();
  await expect(button('Export MP4')).toBeEnabled();
  if (href) {
    await expect(downloadLink).toHaveAttribute('href', href);
    const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
    const movie = testInfo.outputPath('retained.mp4');
    await download.saveAs(movie);
    expect(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', movie])))
      .toBeCloseTo(2, 1);
  }

  await button('Play').click();
  await expect.poll(async () => (await mediaState())[0].time).toBeGreaterThan(before[0].time + 0.1);
  await button('Pause').click();
  if (href) {
    await button('Export MP4').click();
    await expect(downloadLink).toBeVisible({ timeout: 20_000 });
    expect(await downloadLink.getAttribute('href')).not.toBe(href);
  }
  await button('Undo').click();
  await expect(page.getByText('0:01.000 selected', { exact: true })).toBeVisible();

  await page.getByLabel('Choose clip for angle 2').setInputFiles(crowd);
  await expect(page.locator('.angle[data-index="1"] .clip-name')).toHaveText('camera-b.mp4');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  await expect(cut).toBeHidden();
  await expect(button('Undo')).toBeDisabled();
  await expect(downloadLink).toBeHidden();
});

test('commits the latest choice for each angle and releases superseded local URLs', async ({ page }) => {
  await page.route('**/ingest-fixtures/stage.mp4', route => route.fulfill({ path: stage }));
  await page.route('**/ingest-fixtures/crowd.mp4', route => route.fulfill({ path: crowd }));
  await page.goto('/');
  const urls = await page.evaluate(async () => {
    const [stage, crowd] = await Promise.all(['stage.mp4', 'crowd.mp4'].map(async name => {
      const response = await fetch(`./ingest-fixtures/${name}`);
      return response.blob();
    }));
    const created = {};
    const create = URL.createObjectURL;
    URL.createObjectURL = file => (created[file.name] = create(file));
    const choose = (index, name, bytes) => {
      const input = document.querySelector(`.angle[data-index="${index}"] input`);
      const selection = new DataTransfer();
      selection.items.add(new File([bytes], name, { type: 'video/mp4' }));
      input.files = selection.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    try {
      // Dispatch in one task so neither superseded candidate can settle first.
      choose(0, 'stale.mp4', crowd);
      choose(1, 'crowd.mp4', crowd);
      choose(0, 'bad.mp4', 'invalid');
      choose(0, 'stage.mp4', stage);
    } finally {
      URL.createObjectURL = create;
    }
    return created;
  });

  await expect(page.locator('#status')).toHaveText(/Audio matched\./, { timeout: 15_000 });
  await expect(page.locator('#status')).not.toContainText('could not play');
  await expect(page.locator('.angle .clip-name')).toHaveText(['stage.mp4', 'crowd.mp4']);
  const state = await page.evaluate(async urls => {
    const exists = async name => fetch(urls[name]).then(response => response.ok, () => false);
    return {
      active: [...document.querySelectorAll('.screen video')].map(video => video.currentSrc),
      released: !(await exists('stale.mp4')) && !(await exists('bad.mp4')),
    };
  }, urls);
  expect(state).toEqual({ active: [urls['stage.mp4'], urls['crowd.mp4']], released: true });
});

test('a partial demo load keeps the local pair and its edit', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Choose clip for angle 1').setInputFiles(stage);
  await page.getByLabel('Choose clip for angle 2').setInputFiles(crowd);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Record cuts' }).click();
  await seek(page, 1);
  await page.locator('.angle[data-index="1"] .cut').click();
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const currentUrls = () => page.locator('.screen video').evaluateAll(videos => videos.map(video => video.currentSrc));
  const before = await currentUrls();

  // Observe the demo's first decoded frame even though its video is still detached.
  await page.evaluate(() => {
    const load = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function () {
      if (this.src.endsWith('/demo/camera-a.mp4')) {
        this.addEventListener('loadeddata', () => { window.demoFrameDecoded = true; }, { once: true });
      }
      return load.call(this);
    };
  });
  let pendingCrowd;
  await page.route('**/demo/camera-b.mp4', route => { pendingCrowd = route; });
  await page.evaluate(() => {
    const input = document.querySelector('.angle[data-index="1"] input');
    const selection = new DataTransfer();
    selection.items.add(new File(['invalid'], 'bad.mp4', { type: 'video/mp4' }));
    input.files = selection.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#demo').click();
  });
  await expect.poll(() => !!pendingCrowd).toBe(true);
  await expect.poll(() => page.evaluate(() => window.demoFrameDecoded), { timeout: 15_000 }).toBe(true);
  await expect(page.locator('#status')).toHaveText('Checking demo clips…');
  expect(await currentUrls()).toEqual(before);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await pendingCrowd.abort();
  await expect(page.locator('#status')).toContainText('Demo clips are missing.');
  await expect(page.locator('#status')).not.toContainText('Angle 2 could not play.');
  expect(await currentUrls()).toEqual(before);
  await expect(page.getByRole('button', { name: '0:01.0 · Angle 2', exact: true })).toBeVisible();
  await expect(page.locator('#credit')).toBeHidden();
  await page.unroute('**/demo/camera-b.mp4');
  await loadDemo(page);
  await expect(page.locator('.angle .clip-name')).toHaveText(['Stage view', 'Crowd view']);
  await expect(page.locator('#cut-count')).toHaveText('0 switches');
});

test('a failed candidate leaves visual alignment open and can still be applied', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await page.getByRole('button', { name: 'Align visually' }).click();
  const dialog = page.getByRole('dialog', { name: 'Align visually' });
  const reference = dialog.getByRole('spinbutton', { name: 'Angle 1 sample time in seconds' });
  const candidate = dialog.getByRole('spinbutton', { name: 'Angle 2 sample time in seconds' });
  await reference.fill('6');
  await reference.press('Enter');
  await candidate.fill('4');
  await candidate.press('Enter');

  await page.getByLabel('Choose clip for angle 2').setInputFiles(invalid);
  await expect(page.locator('#status')).toContainText('Angle 2 could not play');
  await expect(dialog).toBeVisible();
  await expect(reference).toHaveValue('6.000');
  await expect(candidate).toHaveValue('4.000');
  await dialog.getByRole('button', { name: 'Apply alignment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#offset')).toHaveValue('2.000');
  await expect(page.locator('#status')).toContainText('Visual alignment applied.');
  await expect(page.locator('#status')).toContainText('Your current clip was kept.');
});
