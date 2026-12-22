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

test('replacement asks before losing a Redo-only cut', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await page.click('#record');
  await seek(page, 1.5);
  await page.keyboard.press('2');
  await page.click('#record');
  await page.click('#undo');
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#redo')).toBeEnabled();
  const picker = page.getByLabel('Choose clip for angle 2');
  const prompts = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await picker.setInputFiles(crowd);
  await expect.poll(() => prompts).toEqual([expect.stringContaining('Redo')]);
  await page.click('#redo');
  await expect(page.locator('#cut-count')).toHaveText('1 switch');
  await page.click('#undo');
  await picker.setInputFiles(crowd);
  await expect(page.locator('.angle[data-index="1"] .clip-name')).toHaveText('camera-b.mp4');
  await expect(page.locator('#redo')).toBeDisabled();
  expect(prompts).toHaveLength(2);
});

test('declining a valid replacement keeps a trim-only edit and Undo', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await page.fill('#range-in', '0.5');
  await page.getByRole('button', { name: 'Apply range' }).click();
  const prompts = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  const picker = page.getByLabel('Choose clip for angle 2');
  await picker.setInputFiles(invalid);
  await expect(page.locator('#status')).toContainText('could not play');
  expect(prompts).toHaveLength(0);
  await picker.setInputFiles(crowd);
  await expect.poll(() => prompts).toEqual([expect.stringContaining('Replace Angle 2')]);
  await expect(page.locator('#status')).toContainText('Audio matched.');
  await expect(page.locator('#range-in')).toHaveValue('0.500');
  await expect(page.locator('.angle[data-index="1"] .clip-name')).toHaveText('Crowd view');
  await page.click('#undo');
  await expect(page.locator('#range-in')).toHaveValue('0.000');
  expect(prompts).toHaveLength(1);
});

test('WebKit rejects a bad local seek before asking to discard the current edit', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'Local seek preflight is WebKit-specific');
  await page.goto('/');
  await loadDemo(page);
  await page.fill('#range-in', '0.5');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.fill('#range-out', '2');
  const offset = await page.inputValue('#offset');
  const prompts = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  await page.evaluate(() => {
    const proto = HTMLMediaElement.prototype;
    const time = Object.getOwnPropertyDescriptor(proto, 'currentTime');
    window.seekAttempts = 0;
    Object.defineProperty(proto, 'currentTime', { ...time, set(value) {
      if (!this.isConnected && this.src.startsWith('blob:') && value > 0) {
        window.seekAttempts++;
        if (window.seekAttempts === 1) {
          this.dispatchEvent(new Event('error'));
          return;
        }
        if (window.seekAttempts === 2) value += 0.1;
      }
      time.set.call(this, value);
    } });
  });
  const picker = page.getByLabel('Choose clip for angle 2');
  for (const reason of ['could not play', 'could not prepare']) {
    await picker.setInputFiles(crowd);
    await expect(page.locator('#status')).toContainText(reason);
    await expect(page.locator('#status')).toContainText('Your current clip was kept.');
    await expect(page.locator('#offset')).toHaveValue(offset);
    await expect(page.locator('#range-in')).toHaveValue('0.500');
    await expect(page.locator('#range-out')).toHaveValue('2');
    await expect(page.locator('#undo')).toBeEnabled();
    expect(prompts).toEqual([]);
  }
  await picker.setInputFiles(crowd);
  await expect.poll(() => prompts).toEqual([expect.stringContaining('Replace Angle 2')]);
  await expect(page.locator('.angle[data-index="1"] .clip-name')).toHaveText('Crowd view');
  await expect(page.locator('#range-out')).toHaveValue('2');
});

test('enlarged text keeps both pickers and privacy note inside the viewer', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await page.addStyleTag({ content: ':root { font-size: 200% }' });
  const viewer = await page.locator('.screen').boundingBox();
  for (const item of await page.locator('#setup > *').all()) {
    const box = await item.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(viewer.y);
    expect(box.y + box.height).toBeLessThanOrEqual(viewer.y + viewer.height);
    expect(box.x + box.width).toBeLessThanOrEqual(viewer.x + viewer.width);
  }
});

test('keyboard import focuses alignment when auto-sync skips a pair without overlap', async ({ page }, testInfo) => {
  const long = testInfo.outputPath('long.mp4');
  const short = testInfo.outputPath('short.mp4');
  mkdirSync(testInfo.outputDir, { recursive: true });
  for (const [file, duration] of [[long, '61'], [short, '0.033']]) {
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
      `color=blue:size=160x90:rate=30:duration=${duration}`, '-c:v', 'libx264', '-profile:v', 'baseline', file]);
  }
  await page.goto('/');
  for (const [index, file] of [[1, long], [0, short]]) {
    const pending = page.waitForEvent('filechooser');
    await page.locator('#setup button').nth(index).press('Enter');
    await (await pending).setFiles(file);
    if (index === 1) await expect(page.locator('#setup')).toContainText('long.mp4');
  }
  await expect(page.locator('#status')).toContainText('Auto-sync supports clips up to 60 seconds.');
  await expect(page.locator('#align-visually')).toBeFocused();
});

test('first import lets Angle 2 go first and retries only the failed slot', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  const setup = page.locator('#setup');
  const first = setup.getByRole('button', { name: /Angle 1 · Replay audio/ });
  const second = setup.getByRole('button', { name: /Angle 2/ });
  for (const button of [first, second]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  async function choose(button, file) {
    const pending = page.waitForEvent('filechooser');
    await button.press('Enter');
    await (await pending).setFiles(file);
  }
  await choose(second, crowd);
  await expect(second).toContainText('camera-b.mp4');
  await choose(first, invalid);
  await expect(first).toContainText('Try again');
  await expect(second).toContainText('camera-b.mp4');
  await choose(first, stage);
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  await expect(setup).toBeHidden();
  await expect(page.locator('#play')).toBeFocused();
  await expect(page.locator('.clip-name')).toHaveText(['camera-a.mp4', 'camera-b.mp4']);
});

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
    // The previous link stays visible until the next render succeeds.
    await expect(page.locator('#export-status')).toHaveText('MP4 ready to download.', { timeout: 20_000 });
    await expect(downloadLink).toBeVisible({ timeout: 20_000 });
    expect(await downloadLink.getAttribute('href')).not.toBe(href);
  }
  await button('Undo').click();
  await expect(page.getByText('0:01.000 selected', { exact: true })).toBeVisible();

  page.once('dialog', dialog => dialog.accept());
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
  page.once('dialog', dialog => dialog.accept());
  await loadDemo(page);
  await expect(page.locator('.angle .clip-name')).toHaveText(['Stage view', 'Crowd view']);
  await expect(page.locator('#cut-count')).toHaveText('0 switches');
});

test('a delayed demo asks before closing an in-progress visual alignment', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Choose clip for angle 1').setInputFiles(stage);
  await page.getByLabel('Choose clip for angle 2').setInputFiles(crowd);
  await expect(page.locator('#status')).toContainText('Audio matched.');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/demo/camera-b.mp4', async route => {
    await gate;
    await route.continue();
  });
  await page.click('#demo');
  await page.click('#align-visually');
  const sample = page.getByRole('spinbutton', { name: 'Angle 1 sample time in seconds' });
  await sample.fill('6');
  await sample.press('Enter');
  const prompts = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  release();
  await expect.poll(() => prompts).toEqual([expect.stringContaining('Replace both clips')]);
  await expect(sample).toHaveValue('6.000');
  await expect(page.locator('#visual-sync')).toBeVisible();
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
