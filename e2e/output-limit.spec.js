import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('explains when removing slow motion alone can restore export', async ({ page }, testInfo) => {
  mkdirSync(testInfo.outputDir, { recursive: true });
  const clip = testInfo.outputPath('long.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=10',
    '-t', '61', '-c:v', 'libx264', '-profile:v', 'baseline', '-threads', '1', '-movflags', '+faststart', clip]);
  await page.goto('/');
  for (const angle of [1, 2]) await page.getByLabel(`Choose clip for angle ${angle}`).setInputFiles(clip);
  const save = page.locator('#export');
  const applySpeed = () => page.getByRole('button', { name: 'Apply slow motion' }).click();
  const range = async end => {
    await page.fill('#range-out', String(end));
    await page.getByRole('button', { name: 'Apply range' }).click();
  };
  await expect(save).toHaveAccessibleDescription(/^Shorten the export range/);
  await expect(save).toBeDisabled();
  await page.fill('#slow-start', '0');
  await page.fill('#slow-end', '1');
  await applySpeed();
  await expect(page.locator('#range-duration')).toContainText('1:02.000 output');
  await expect(save).toHaveAccessibleDescription(/^Shorten the export range/);
  await page.click('#remove-slow');
  await expect(save).toBeDisabled();
  await range(60);
  await expect(save).toBeEnabled();
  await range(16);
  await page.click('#use-range');
  await page.selectOption('#slow-rate', '0.25');
  await applySpeed();
  await expect(page.locator('#range-duration')).toContainText('1:04.000 output');
  await expect(save).toBeDisabled();
  await expect(save).toHaveAccessibleDescription(/Slow motion puts the output over 60 seconds/);
  await expect(page.getByText(/Slow motion puts the output over 60 seconds/)).toBeVisible();
  await page.selectOption('#slow-rate', '0.5');
  await applySpeed();
  await expect(save).toBeEnabled();
  await expect(save).not.toHaveAccessibleDescription(/over 60 seconds/);
});
