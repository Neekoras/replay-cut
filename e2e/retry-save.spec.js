import { expect, test } from '@playwright/test';

const saved = page => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('replay-cut:edit:')));
const retry = page => page.getByRole('button', { name: 'Retry save', exact: true });

for (const forget of [false, true]) {
  test(`reverting a failed draft clears retry on a ${forget ? 'forgotten' : 'clean'} edit`, async ({ page }) => {
    await page.goto('/');
    await page.click('#demo');
    await expect(page.locator('#status')).toContainText('Audio matched', { timeout: 25000 });
    if (forget) {
      await page.fill('#range-out', '3');
      await page.getByRole('button', { name: 'Apply range', exact: true }).click();
      page.once('dialog', dialog => dialog.accept());
      await page.click('#forget-edit');
    }
    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    });
    await page.fill('#range-in', '0.25');
    await expect(retry(page)).toBeVisible();
    await page.fill('#range-in', '0');
    await expect(retry(page)).toBeHidden();
    if (forget) await expect(page.locator('#save-state')).toContainText('Saved edit removed');
    else await expect(page.locator('#recovery')).toBeHidden();
    expect(await saved(page)).toBeUndefined();
  });
}

async function limitHistoryStorage(page) {
  test.setTimeout(90000);
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched', { timeout: 30000 });
  await page.fill('#range-out', '3');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    window.blockWrites = 'history';
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('replay-cut:edit:') && (window.blockWrites === 'all' ||
        (window.blockWrites === 'history' && !JSON.parse(value).historyOmitted))) {
        throw new DOMException('Full', 'QuotaExceededError');
      }
      return write.call(this, key, value);
    };
  });
  await page.fill('#range-out', '2');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await page.click('#undo');
  await expect(page.locator('#save-state')).toContainText('history could not be saved');
}

test('retry restores both stacks without an edit and keeps the fallback while full', async ({ page, context }, info) => {
  await limitHistoryStorage(page);
  const fallback = await saved(page);
  expect(JSON.parse(fallback[1]).historyOmitted).toBe(true);
  await page.locator('#recovery').screenshot({ path: info.outputPath('pressure.png') });
  await retry(page).click();
  expect(await saved(page)).toEqual(fallback);
  await expect(retry(page)).toBeEnabled();
  await page.evaluate(() => { window.blockWrites = false; });
  await retry(page).press('Enter');
  await expect(retry(page)).toBeHidden();
  await expect(page.locator('#save-state')).toContainText('Edit saved in this browser.');
  await page.locator('#recovery').screenshot({ path: info.outputPath('saved.png') });
  const reopened = await context.newPage();
  await reopened.goto('/');
  await reopened.click('#demo');
  await expect(reopened.locator('#save-state')).toContainText('Edit restored', { timeout: 25000 });
  await expect(reopened.locator('#undo')).toBeEnabled();
  await reopened.click('#redo');
  await expect(reopened.locator('#range-out')).toHaveValue('2.000');
  await reopened.click('#undo');
  await expect(reopened.locator('#range-out')).toHaveValue('3.000');
});

test('retry returns only after a competing tab restores the expected bytes', async ({ page, context }) => {
  await limitHistoryStorage(page);
  const [key, expected] = await saved(page);
  await page.evaluate(() => { window.blockWrites = 'all'; });
  await page.fill('#range-in', '0.25');
  await expect(page.locator('#save-state')).toContainText('Autosave unavailable');
  await page.evaluate(() => { window.blockWrites = false; });
  const rival = await context.newPage();
  await rival.goto('/');
  const write = value => rival.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
  await write(`${expected} `);
  await expect(page.locator('#save-state')).toContainText('Another tab');
  await expect(retry(page)).toBeHidden();
  await write(expected);
  await expect(retry(page)).toBeVisible();
  expect(await saved(page)).toEqual([key, expected]);
  await retry(page).click();
  expect(JSON.parse((await saved(page))[1]).drafts.range[0]).toBe('0.25');
});

test('an edit begun during a conflict can be retried after exact restoration', async ({ page, context }) => {
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched', { timeout: 25000 });
  await page.fill('#range-out', '3');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  const [key, expected] = await saved(page);
  const rival = await context.newPage();
  await rival.goto('/');
  const write = value => rival.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
  await write(`${expected} `);
  await expect(page.locator('#save-state')).toContainText('Another tab');
  await page.fill('#range-in', '0.25');
  await page.getByRole('button', { name: 'Apply range', exact: true }).click();
  await expect(retry(page)).toBeHidden();
  expect(await saved(page)).toEqual([key, `${expected} `]);
  await write(expected);
  await expect(retry(page)).toBeVisible();
  expect(await saved(page)).toEqual([key, expected]);
  await retry(page).click();
  await rival.click('#demo');
  await expect(rival.locator('#save-state')).toContainText('Edit restored');
  await expect(rival.locator('#range-in')).toHaveValue('0.250');
  await rival.click('#undo');
  await expect(rival.locator('#range-in')).toHaveValue('0.000');
});

test('retry refuses a competing write even before a storage event', async ({ page }) => {
  await limitHistoryStorage(page);
  const [key, value] = await saved(page);
  const competing = `${value} `;
  await page.evaluate(([k, v]) => {
    window.blockWrites = false;
    localStorage.setItem(k, v);
  }, [key, competing]);
  await retry(page).click();
  await expect(page.locator('#save-state')).toContainText('Another tab');
  expect(await saved(page)).toEqual([key, competing]);
  await expect(retry(page)).toBeHidden();
});

test('retry after total failure saves the latest draft, never revives a forgotten edit', async ({ page }) => {
  await limitHistoryStorage(page);
  await page.evaluate(() => { window.blockWrites = 'all'; });
  await page.fill('#range-in', '0.25');
  await expect(page.locator('#save-state')).toContainText('Autosave unavailable');
  await page.evaluate(() => { window.blockWrites = false; });
  await retry(page).click();
  expect(JSON.parse((await saved(page))[1]).drafts.range[0]).toBe('0.25');
  page.once('dialog', dialog => dialog.accept());
  await page.click('#forget-edit');
  await expect(retry(page)).toBeHidden();
  expect(await saved(page)).toBeUndefined();
});
