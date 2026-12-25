import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';

let clips;
let wrongWithSameName;

test.beforeAll(({}, info) => {
  const dir = info.outputPath('relink-clips');
  mkdirSync(join(dir, 'wrong'), { recursive: true });
  const filenames = [
    'Touchline <em>original.mp4',
    `North-stand-${'original-tournament-footage-'.repeat(4)}camera.mp4`,
    'South stand.mp4',
  ];
  clips = filenames.map((name, index) => {
    const path = join(dir, name);
    const source = ['color=red:', 'testsrc2=', 'color=blue:'][index];
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i',
      `${source}size=320x180:rate=30:duration=5`, '-c:v', 'libx264', '-profile:v', 'baseline',
      '-pix_fmt', 'yuv420p', '-threads', '1', '-movflags', '+faststart', path]);
    return path;
  });
  wrongWithSameName = join(dir, 'wrong', filenames[1]);
  copyFileSync(clips[0], wrongWithSameName);
});

const guide = page => page.getByRole('region', { name: 'Resume a saved edit' });
const row = (page, angle) => guide(page).locator('.relink-clip').nth(angle - 1);
const saves = page => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));

async function choose(page, button, path, isMobile) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    isMobile ? button.tap() : button.press('Enter'),
  ]);
  await chooser.setFiles(path);
}

async function loadLocal(page, paths) {
  for (const [index, path] of paths.entries()) {
    await page.getByLabel(`Choose clip for angle ${index + 1}`).setInputFiles(path);
  }
}

async function editRange(page, out) {
  await page.fill('#range-out', out);
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
}

async function setOffset(page, offset) {
  await page.fill('#offset', offset);
  await page.locator('#offset').press('Tab');
}

async function saveLocal(page, paths, offset, out, redoOut) {
  await loadLocal(page, paths);
  await expect(page.locator('#status')).toContainText('Align visually', { timeout: 15000 });
  await setOffset(page, offset);
  await editRange(page, out);
  if (redoOut) {
    await editRange(page, redoOut);
    await page.click('#undo');
  }
  await expect(page.locator('#save-state')).toContainText('Edit saved');
}

test('relinks only the wrong angle even if the playable file has the expected name', async ({ page, context, isMobile }, info) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(guide(page)).toBeHidden();
  await saveLocal(page, clips.slice(0, 2), '1', '2.5', '3');
  const saved = await saves(page);
  expect(Object.keys(saved)).toHaveLength(1);
  await page.close();

  const reopened = await context.newPage();
  if (isMobile) await reopened.setViewportSize({ width: 375, height: 667 });
  await reopened.goto('/');
  await expect(guide(reopened).locator('bdi')).toHaveText(clips.slice(0, 2).map(path => basename(path)));
  await expect(guide(reopened).locator('bdi em')).toHaveCount(0);
  await expect(row(reopened, 1)).toContainText('Angle 1');
  await expect(row(reopened, 2)).toContainText('Angle 2');
  await reopened.screenshot({ path: info.outputPath('relink-start.png'), scale: 'css' });
  await choose(reopened, row(reopened, 1).getByRole('button', { name: 'Choose Angle 1' }), clips[0], isMobile);
  await expect(row(reopened, 1)).toContainText('Matched');
  const missing = row(reopened, 2).getByRole('button', { name: 'Choose Angle 2' });
  await expect(missing).toHaveAccessibleDescription(basename(clips[1]));
  await expect(missing).toBeInViewport({ ratio: 1 });
  await reopened.screenshot({ path: info.outputPath('relink-partial.png'), scale: 'css' });
  const originalVideo = await reopened.locator('#video-a').elementHandle();

  await choose(reopened, missing, { name: 'bad.mp4', mimeType: 'video/mp4', buffer: Buffer.from('broken') }, isMobile);
  await expect(reopened.locator('#status')).toContainText('same original');
  await expect(reopened.locator('#status')).not.toContainText('Choose the other angle');
  await expect(row(reopened, 1)).toContainText('Matched');

  await choose(reopened, missing, wrongWithSameName, isMobile);
  await expect(reopened.locator('#status')).toContainText('Align visually', { timeout: 15000 });
  await expect(reopened.locator('#offset')).toHaveValue('0.000');
  await expect(reopened.locator('.angle[data-index="1"] .clip-name')).toHaveText(basename(clips[1]));
  await expect(row(reopened, 1)).toContainText('Matched');
  await expect(row(reopened, 2)).toContainText('Doesn’t match');
  await expect(row(reopened, 1).getByRole('button')).toHaveCount(0);
  const retry = row(reopened, 2).getByRole('button', { name: 'Replace Angle 2' });
  await expect(retry).toBeInViewport({ ratio: 1 });
  expect(await reopened.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(reopened.viewportSize().width);
  expect(await saves(reopened)).toEqual(saved);
  await reopened.screenshot({ path: info.outputPath('relink-wrong.png'), scale: 'css' });

  await choose(reopened, retry, clips[1], isMobile);
  await expect(reopened.locator('#save-state')).toContainText('Edit restored');
  await expect(guide(reopened)).toBeHidden();
  expect(await originalVideo.evaluate(node => node === document.querySelector('#video-a'))).toBe(true);
  expect(await saves(reopened)).toEqual(saved);
  await expect(reopened.locator('#offset')).toHaveValue('1.000');
  await expect(reopened.locator('#range-duration')).toHaveText('0:02.500 selected');
  await expect(reopened.locator('#undo')).toBeEnabled();
  await expect(reopened.locator('#redo')).toBeEnabled();
  await reopened.click('#redo');
  await expect(reopened.locator('#range-duration')).toHaveText('0:03.000 selected');
  await reopened.click('#undo');
  await expect(reopened.locator('#range-duration')).toHaveText('0:02.500 selected');
  await reopened.click('#undo');
  await expect(reopened.locator('#range-duration')).toHaveText('0:04.000 selected');
});

test('keeps both originals visible when two saved edits share one angle', async ({ page, isMobile }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await saveLocal(page, [clips[0], clips[1]], '0.5', '2');
  await page.reload();
  await saveLocal(page, [clips[0], clips[2]], '1', '3');
  const both = await saves(page);
  expect(Object.keys(both)).toHaveLength(2);

  for (const [path, offset, duration] of [[clips[1], '0.500', '0:02.000'], [clips[2], '1.000', '0:03.000']]) {
    await page.reload();
    await page.getByLabel('Choose clip for angle 1').setInputFiles(clips[0]);
    await expect(guide(page).getByText('Matched', { exact: true })).toHaveCount(2);
    await expect(guide(page).getByRole('button', { name: 'Choose Angle 2' })).toHaveCount(2);
    const pair = guide(page).locator('.relink-pair').filter({ hasText: basename(path) });
    await choose(page, pair.getByRole('button', { name: 'Choose Angle 2' }), path, isMobile);
    await expect(page.locator('#save-state')).toContainText('Edit restored');
    await expect(page.locator('#offset')).toHaveValue(offset);
    await expect(page.locator('#range-duration')).toHaveText(`${duration} selected`);
    expect(await saves(page)).toEqual(both);
  }
});

test('a card rejects another saved original before opening the wrong edit', async ({ page, isMobile }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await saveLocal(page, [clips[0], clips[1]], '1', '2.5', '3');
  await page.reload();
  await saveLocal(page, [clips[0], clips[2]], '0.5', '3.5');
  await page.reload();
  await saveLocal(page, [clips[2], clips[0]], '0.25', '2');
  const saved = await saves(page);
  await page.reload();
  if (isMobile) await page.setViewportSize({ width: 375, height: 667 });
  const card = guide(page).locator('.relink-pair').filter({ hasText: basename(clips[1]) });
  for (const index of [0, 1]) {
    const button = card.getByRole('button', { name: `Choose Angle ${index + 1}` });
    await choose(page, button, clips[2], isMobile);
    await expect(page.locator('#relink-message')).toContainText(`doesn’t match Angle ${index + 1}`);
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#setup')).toBeVisible();
    expect(await saves(page)).toEqual(saved);
    await choose(page, button, clips[index], isMobile);
    if (!index) await expect(card).toContainText('Matched');
  }
  await expect(page.locator('#save-state')).toContainText('Edit restored');
  await expect(page.locator('#offset')).toHaveValue('1.000');
  await expect(page.locator('#range-duration')).toHaveText('0:02.500 selected');
  await expect(page.locator('#redo')).toBeEnabled();
  expect(await saves(page)).toEqual(saved);
});

async function competingSave(page, context, paths) {
  const other = await context.newPage();
  await other.goto('/');
  await saveLocal(other, paths, '0.5', '3');
  await expect(other.locator('#range-duration')).toHaveText('0:03.000 selected');
  const saved = await saves(other);
  // WebKit can still expose the draft in the picker tab after Apply in the writer.
  await expect.poll(() => saves(page)).toEqual(saved);
  await other.close();
  return saved;
}

test('a second tab saving a new pair cannot redirect an open picker', async ({ page, context, isMobile }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await saveLocal(page, [clips[0], clips[1]], '1', '2.5');
  await page.reload();
  await loadLocal(page, [clips[0]]);
  await expect(row(page, 1)).toContainText('Matched');
  const saved = await competingSave(page, context, [clips[0], clips[2]]);
  const button = row(page, 2).getByRole('button');
  await choose(page, button, clips[2], isMobile);
  await expect(page.locator('#relink-message')).toContainText('doesn’t match Angle 2');
  await expect(button).toBeInViewport({ ratio: 1 });
  await choose(page, button, clips[1], isMobile);
  await expect(page.locator('#offset')).toHaveValue('1.000');
  expect(await saves(page)).toEqual(saved);
});

for (const filtered of [false, true]) test(`a competing pair cannot redirect a ${filtered ? 'filtered' : 'rebuilt'} card`, async ({ page, context, isMobile }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await saveLocal(page, [clips[0], clips[1]], '1', '2.5');
  await page.reload();
  if (filtered) {
    await saveLocal(page, [clips[2], clips[0]], '0.25', '2');
    await page.reload();
  }
  const card = guide(page).locator('.relink-pair').filter({ hasText: basename(clips[1]) });
  const button = card.getByRole('button', { name: 'Choose Angle 2' });
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), isMobile ? button.tap() : button.click()]);
  // Force a card rebuild while the second picker still holds the original action.
  await loadLocal(page, [clips[2]]);
  if (filtered) await expect(card).toHaveCount(0);
  else await expect(row(page, 1).getByText('Doesn’t match')).toBeVisible();
  const saved = await competingSave(page, context, [clips[2], clips[1]]);
  await picker.setFiles(clips[1]);
  await expect(page.locator('#relink-message')).toContainText('Angle 1 first');
  const retry = card.getByRole('button', { name: 'Replace Angle 1' });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await choose(page, retry, clips[0], isMobile);
  await expect(row(page, 1)).toContainText('Matched');
  await choose(page, button, clips[1], isMobile);
  await expect(page.locator('#offset')).toHaveValue('1.000');
  expect(await saves(page)).toEqual(saved);
});

for (const deleted of [false, true]) test(`a filtered picker releases its staged clip if ${deleted ? 'the save is deleted' : 'storage disappears'}`, async ({ page, isMobile }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await saveLocal(page, [clips[0], clips[1]], '1', '2.5');
  await page.reload();
  await saveLocal(page, [clips[2], clips[0]], '0.25', '2');
  await page.reload();
  const card = guide(page).locator('.relink-pair').filter({ hasText: basename(clips[1]) });
  const button = card.getByRole('button', { name: 'Choose Angle 2' });
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), isMobile ? button.tap() : button.click()]);
  await loadLocal(page, [clips[2]]);
  await expect(card).toHaveCount(0);
  if (deleted) {
    await page.evaluate(name => {
      const key = Object.keys(localStorage).find(key => key.includes(name));
      if (!key) throw new Error('Expected the pending saved pair');
      localStorage.removeItem(key);
    }, basename(clips[1]));
    await picker.setFiles(clips[1]);
    await expect(page.locator('#relink-message')).toContainText('saved edit was removed');
    await expect(page.locator('#status')).toContainText('Choose the other angle');
    await expect(card).toHaveCount(0);
    await expect(guide(page).locator('.relink-pair')).toHaveCount(1);
    await choose(page, guide(page).getByRole('button', { name: 'Choose Angle 2' }), clips[0], isMobile);
    await expect(page.locator('#offset')).toHaveValue('0.250');
    return;
  }
  await page.evaluate(() => {
    const storage = window.localStorage;
    Object.defineProperty(window, 'localStorage', { get() {
      if (!window.allowStorage) throw new DOMException('Denied', 'SecurityError');
      return storage;
    } });
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }));
  });
  await picker.setFiles(clips[1]);
  await expect(page.locator('#relink-message')).toContainText('Cannot check saved edits');
  await expect(page.locator('#status')).not.toContainText('Checking');
  await expect(button).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => { window.allowStorage = true; });
  await choose(page, card.getByRole('button', { name: 'Replace Angle 1' }), clips[0], isMobile);
  await expect(card.getByText('Matched', { exact: true })).toBeVisible();
  await choose(page, button, clips[1], isMobile);
  await expect(page.locator('#offset')).toHaveValue('1.000');
});

test('setup keeps a one-clip retry visible ahead of a reversed pair', async ({ page, isMobile }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await saveLocal(page, [clips[0], clips[1]], '1', '2');
  await page.reload();
  await saveLocal(page, [clips[1], clips[2]], '0.5', '3', '3.5');
  const both = await saves(page);
  await page.reload();
  if (isMobile) await page.setViewportSize({ width: 375, height: 667 });
  for (const [index, path] of [clips[1], clips[0]].entries()) {
    await choose(page, page.locator('#setup button').nth(index), path, isMobile);
    if (!index) await expect(row(page, 1)).toContainText('Matched');
  }
  await expect(page.locator('#status')).toContainText('Align visually', { timeout: 15000 });
  await expect(row(page, 1)).toContainText('Matched');
  const retry = guide(page).getByRole('button', { name: 'Replace Angle 2' });
  await expect(retry).toHaveAccessibleDescription(basename(clips[2]));
  await expect(retry).toBeInViewport({ ratio: 1 });
  await choose(page, retry, clips[2], isMobile);
  await expect(page.locator('#save-state')).toContainText('Edit restored');
  await expect(page.locator('#offset')).toHaveValue('0.500');
  await expect(page.locator('#range-duration')).toHaveText('0:03.000 selected');
  await expect(page.locator('#redo')).toBeEnabled();
  expect(await saves(page)).toEqual(both);
});

test('a reversed pair starts fresh and can be saved and reopened in either order', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  const local = clips.slice(0, 2);
  const reversed = [...local].reverse();
  await saveLocal(page, local, '1', '2');
  const original = await saves(page);
  await page.reload();
  await loadLocal(page, reversed);
  await expect(guide(page).getByRole('status')).toContainText('opposite angle order');
  await expect(guide(page).getByRole('button', { name: /^Replace Angle/ })).toHaveCount(2);
  await expect(page.locator('#offset')).toHaveValue('0.000');
  expect(await saves(page)).toEqual(original);
  await guide(page).getByRole('button', { name: 'Hide recovery' }).click();
  await expect(guide(page)).toBeHidden();
  await setOffset(page, '-0.5');
  await editRange(page, '3');
  const both = await saves(page);
  expect(Object.keys(both)).toHaveLength(2);
  expect(both).toMatchObject(original);

  for (const [pair, offset, duration] of [[local, '1.000', '0:02.000'], [reversed, '-0.500', '0:03.000']]) {
    await page.reload();
    await loadLocal(page, pair);
    await expect(page.locator('#save-state')).toContainText('Edit restored');
    await expect(page.locator('#offset')).toHaveValue(offset);
    await expect(page.locator('#range-duration')).toHaveText(`${duration} selected`);
  }
});

for (const scenario of ['reloading a demo', 'choosing an original', 'losing storage access']) test(`removing the last save while ${scenario} explains the cancellation`, async ({ page, isMobile }) => {
  const demo = scenario === 'reloading a demo';
  const denied = scenario === 'losing storage access';
  test.setTimeout(60000);
  await page.goto('/');
  if (demo) {
    await page.click('#demo');
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 30000 });
    await editRange(page, '2');
  } else await saveLocal(page, [clips[0], clips[1]], '1', '2.5');
  await page.reload();
  const action = guide(page).getByRole('button', { name: demo ? 'Reload demo' : 'Choose Angle 1' });
  // Delete after the click handler starts loading, before the first frame arrives.
  await action.evaluate((button, denied) => button.addEventListener('click', () => {
    const key = Object.keys(localStorage).find(key => key.startsWith('replay-cut:edit:'));
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: null }));
    if (denied) Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });
  }, { once: true }), denied);
  if (demo) await action.click();
  else await choose(page, action, clips[0], isMobile);
  await expect(page.locator('#status')).toContainText(denied ? 'Cannot check saved edits' : 'saved edit was removed');
  await expect(guide(page)).toBeHidden();
  await expect(page.locator('#setup')).toBeVisible();
  await expect(page.locator('#video-a')).not.toHaveAttribute('src', /.+/);
});

test('demo-only saves offer a single action to reload the demo', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await editRange(page, '2');
  await page.reload();
  await expect(guide(page).locator('bdi')).toHaveText(['Stage view', 'Crowd view']);
  await expect(guide(page).getByRole('button', { name: /^Choose Angle/ })).toHaveCount(0);
  await guide(page).getByRole('button', { name: 'Reload demo' }).click();
  await expect(page.locator('#save-state')).toContainText('Edit restored');
  await expect(page.locator('#range-duration')).toHaveText('0:02.000 selected');
});

test('blocked storage still lets a new edit proceed', async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage denied', 'SecurityError'); } });
  });
  await page.goto('/');
  await expect(page.locator('#save-state')).toContainText('Autosave unavailable');
  await expect(guide(page)).toBeHidden();
  await loadLocal(page, clips.slice(0, 2));
  await expect(page.locator('#status')).toContainText('Align visually', { timeout: 15000 });
  await editRange(page, '2');
  await expect(page.locator('#range-duration')).toHaveText('0:02.000 selected');
  await expect(page.locator('#save-state')).toContainText('Autosave unavailable');
});

test('a damaged edit still identifies its clips and reports the restore failure', async ({ page, isMobile }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await saveLocal(page, clips.slice(0, 2), '1', '2');
  const [key] = Object.keys(await saves(page));
  await page.evaluate(key => localStorage.setItem(key, '{'), key);
  await page.reload();
  await choose(page, row(page, 1).getByRole('button', { name: 'Choose Angle 1' }), clips[0], isMobile);
  await expect(row(page, 1)).toContainText('Matched');
  await choose(page, row(page, 2).getByRole('button', { name: 'Choose Angle 2' }), clips[1], isMobile);
  await expect(guide(page)).toBeHidden();
  await expect(page.locator('#save-state')).toContainText('Could not restore this edit');
  expect(await saves(page)).toEqual({ [key]: '{' });
  await expect(page.locator('#status')).toContainText('Align visually', { timeout: 15000 });
  await editRange(page, '3');
  await expect(page.locator('#save-state')).toContainText('Edit saved');
  expect(JSON.parse((await saves(page))[key]).trim.end).toBe(3);
});
