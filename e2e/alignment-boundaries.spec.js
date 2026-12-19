import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';

test('dense cuts keep their order after adjusting sync', async ({ page }) => {
  const button = name => page.getByRole('button', { name, exact: true });
  const offset = page.locator('#offset');
  const markers = page.locator('#cut-track button');
  const seek = seconds => page.locator('#timeline').evaluate((slider, seconds) => {
    slider.value = seconds;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, seconds);
  await page.goto('/');
  await button('Load demo').click();
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 15000 });
  await offset.fill('0');
  await offset.press('Tab');
  await button('Record cuts').click();
  for (const [time, key] of [[1, '2'], [1.001, '1'], [1.002, '2']]) {
    await seek(time);
    await page.keyboard.press(key);
  }
  await button('Stop recording').click();
  await expect(markers).toHaveCount(3);
  await offset.fill('0.0006');
  await offset.press('Tab');
  await markers.first().press('ArrowRight');
  await markers.last().press('ArrowLeft');
  for (const key of ['ArrowLeft', 'ArrowRight']) {
    const middle = markers.nth(1);
    await expect(middle).toHaveAttribute('aria-label', 'Angle 1 cut: 0:01.000');
    await middle.press(key);
  }
  await expect(markers.nth(1)).toHaveAttribute('aria-label', 'Angle 1 cut: 0:01.000');
  await markers.nth(1).press('Enter');
  await expect(page.locator('.screen')).toHaveAttribute('data-angle', '0');
  expect(await page.locator('#video-a').evaluate(video => video.currentTime)).toBeCloseTo(1.001, 5);
});

test('the exact 50 ms minimum is inclusive in the dialog and editor', async ({ page }, testInfo) => {
  const clip = testInfo.outputPath('seven-second-clip.mp4');
  mkdirSync(dirname(clip), { recursive: true });
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=80x48:r=30:d=7',
    '-c:v', 'libx264', '-threads:v', '1', '-preset', 'ultrafast', clip]);
  await page.goto('/');
  for (const angle of [1, 2]) {
    await page.getByLabel(`Choose clip for angle ${angle}`).setInputFiles(clip);
  }
  await expect(page.locator('#offset')).toBeEnabled();
  await page.getByRole('button', { name: 'Align visually' }).click();
  const dialog = page.getByRole('dialog', { name: 'Align visually' });
  const angle1 = dialog.getByRole('spinbutton', { name: 'Angle 1 sample time in seconds' });
  const angle2 = dialog.getByRole('spinbutton', { name: 'Angle 2 sample time in seconds' });
  const apply = dialog.getByRole('button', { name: 'Apply alignment' });
  await angle2.fill('0');
  await angle2.press('Enter');
  await angle1.fill('6.951');
  await angle1.press('Enter');
  await expect(dialog.getByRole('status')).toContainText('no usable shared playback');
  await expect(apply).toBeDisabled();
  await angle1.fill('6.950');
  await angle1.press('Enter');
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.locator('#offset')).toHaveValue('6.950');
  await expect(page.locator('#timeline')).toBeEnabled();
});
