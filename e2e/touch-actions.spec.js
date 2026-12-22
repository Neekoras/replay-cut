import { expect, test } from '@playwright/test';

test('time fields show milliseconds at enlarged text sizes and remain easy to tap', async ({ page }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.click('#record');
  await page.locator('#timeline').fill('1.234');
  await page.keyboard.press('2');
  await page.click('#record');
  await page.locator('#cut-list button').click();
  const fields = page.locator('#offset, #cut-time, #range-in, #range-out, #slow-start, #slow-end');
  await expect(fields).toHaveCount(6);
  for (const [width, height, zoom] of [[1366, 768, 100], [1366, 768, 200], [375, 667, 100], [320, 568, 200], [568, 320, 200]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(size => { document.documentElement.style.fontSize = `${size}%`; }, zoom);
    const clipped = await fields.evaluateAll(inputs => {
      const context = document.createElement('canvas').getContext('2d');
      return inputs.filter(el => {
        const style = getComputedStyle(el);
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const sample = el.id === 'offset' ? '-12345.678' : '86399.999';
        // Firefox already excludes the native stepper from clientWidth.
        // Reserve it once, using the smaller of the two content estimates.
        const stepper = matchMedia('(pointer: fine)').matches ? 18 : 0;
        const inner = el.offsetWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
        const available = Math.min(el.clientWidth, inner - stepper) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const touch = matchMedia('(max-width: 830px), (any-pointer: coarse)').matches;
        return context.measureText(sample).width > available || (touch && el.offsetHeight < 44) ||
          el.getBoundingClientRect().right > innerWidth;
      }).map(el => el.id);
    });
    expect(clipped).toEqual([]);
    const earlier = await page.locator('#cut-back').boundingBox();
    const later = await page.locator('#cut-forward').boundingBox();
    expect(earlier.y).toBeCloseTo(later.y, 0);
    expect(earlier.x + earlier.width).toBeLessThan(later.x);
    expect(later.x + later.width).toBeLessThanOrEqual(width + 1);
  }
  await page.fill('#range-out', '12.345');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(page.locator('#range-out')).toHaveValue('12.345');
  await expect(page.locator('#range-duration')).toContainText('0:12.345 selected');
  await page.click('#cut-forward');
  await expect(page.locator('#cut-time')).toHaveValue('1.267');
  await page.click('#cut-back');
  await expect(page.locator('#cut-time')).toHaveValue('1.234');
});

test('small edit panels keep history together and export actions touch-sized', async ({ page, browserName }) => {
  test.setTimeout(75000);
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  const check = async () => {
    const undo = await page.locator('#undo').boundingBox();
    const redo = await page.locator('#redo').boundingBox();
    expect(undo.y).toBeCloseTo(redo.y, 0);
    expect(undo.x + undo.width).toBeLessThan(redo.x);
    const targets = page.locator('.edit-actions button:visible, .edit-actions a:visible');
    for (const target of await targets.all()) {
      const box = await target.boundingBox();
      // Firefox can report 43.99997 when subtracting viewport coordinates.
      expect(await target.evaluate(el => parseFloat(getComputedStyle(el).height))).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width + 1);
    }
  };
  for (const [width, height, size] of [[568, 320, 100], [320, 568, 200], [375, 667, 100]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => { document.documentElement.style.fontSize = `${value}%`; }, size);
    await check();
    await page.click('#record');
    await check();
    await page.click('#record');
  }
  if (browserName !== 'chromium') return;
  await page.fill('#range-out', '1');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.click('#export');
  await expect(page.getByRole('button', { name: 'Watch MP4' })).toBeVisible({ timeout: 25000 });
  await expect(page.locator('#download')).toBeVisible();
  await check();
});
