import { expect, test } from '@playwright/test';

const guarded = page => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));

for (const failure of ['blocked', 'quota']) {
  test(`protects the previous manual offset after a ${failure} rematch save`, async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/');
    await page.click('#demo');
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 30000 });
    expect(await guarded(page)).toBe(false);
    await page.fill('#offset', '0.25');
    await page.locator('#offset').press('Tab');
    await page.evaluate(failure => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('replay-cut:edit:')) {
          if (failure === 'blocked') throw new DOMException('Denied', 'SecurityError');
          if (JSON.parse(value).alignments) throw new DOMException('Full', 'QuotaExceededError');
        }
        return write.call(this, key, value);
      };
    }, failure);
    await page.click('#sync');
    await expect(page.locator('#save-state')).toContainText(failure === 'blocked' ? 'Autosave unavailable' : 'history could not be saved');
    await expect(page.locator('#offset')).toHaveValue('-2.540');
    expect(await guarded(page)).toBe(true);
    await page.click('#undo-alignment');
    await expect(page.locator('#offset')).toHaveValue('0.250');
    await page.click('#undo-alignment');
    await page.click('#undo-alignment');
    await expect(page.locator('#undo-alignment')).toBeHidden();
    await expect(page.locator('#offset')).toHaveValue('0.000');
    // The final write has no history, so it fits the quota but still fails if blocked.
    expect(await guarded(page)).toBe(failure === 'blocked');
  });
}

for (const failure of ['blocked', 'history only', 'removed in another tab']) {
  test(`protects the final Undo when storage is ${failure}`, async ({ page, context }) => {
    test.setTimeout(60000);
    await page.goto('/');
    await page.click('#demo');
    await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 30000 });
    expect(await guarded(page)).toBe(false);
    await page.fill('#range-in', '1');
    await page.getByRole('button', { name: 'Apply range' }).click();
    await expect(page.locator('#save-state')).toContainText('Edit saved');
    await page.evaluate(failure => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('replay-cut:edit:') && !window.allowWrites) {
          if (failure === 'blocked') throw new DOMException('Denied', 'SecurityError');
          if (failure === 'history only' && JSON.parse(value).future) throw new DOMException('Full', 'QuotaExceededError');
        }
        return write.call(this, key, value);
      };
    }, failure);
    await page.click('#undo');
    await expect(page.locator('#redo')).toBeEnabled();
    if (failure === 'removed in another tab') {
      expect(await guarded(page)).toBe(false);
      const other = await context.newPage();
      await other.goto('/');
      const saved = await other.evaluate(() => Object.entries(localStorage));
      await other.evaluate(() => localStorage.clear());
      await expect(page.locator('#save-state')).toContainText('Another tab');
      expect(await guarded(page)).toBe(true);
      await other.evaluate(entries => {
        for (const [key, value] of entries) localStorage.setItem(key, value);
      }, saved);
      await expect.poll(() => guarded(page)).toBe(false);
      await other.evaluate(() => localStorage.clear());
      await expect(page.locator('#save-state')).toContainText('Another tab');
    } else {
      await expect(page.locator('#save-state')).toContainText(failure === 'blocked' ? 'Autosave unavailable' : 'history could not be saved');
    }
    expect(await guarded(page)).toBe(true);
    await page.evaluate(() => { window.allowWrites = true; });
    await page.click('#redo');
    await expect(page.locator('#range-in')).toHaveValue('1.000');
    await page.click('#undo');
    expect(await guarded(page)).toBe(failure === 'removed in another tab');
  });
}
