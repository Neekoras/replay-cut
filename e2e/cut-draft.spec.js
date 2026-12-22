import { expect, test } from '@playwright/test';

test('protects draft camera and time from saved switch actions', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await page.click('#demo');
  await expect(page.locator('#status')).toContainText('Audio matched.', { timeout: 20000 });
  await page.click('#record');
  for (const [time, key] of [[1, '2'], [4, '1']]) {
    await page.locator('#timeline').evaluate((input, value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, time);
    await page.keyboard.press(key);
  }
  await page.click('#record');
  const list = page.locator('#cut-list button');
  const markers = page.locator('#cut-track button');
  const time = page.locator('#cut-time');
  const angle = page.locator('#cut-angle');
  await list.first().click();
  const saved = await list.allTextContents();
  await time.fill('1.7');
  await angle.selectOption('0');
  let accept = false;
  const messages = [];
  page.on('dialog', async dialog => {
    messages.push(dialog.message());
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  await list.first().click();
  await markers.first().click();
  expect(messages).toEqual([]);
  const other = markers.last();
  const position = await other.getAttribute('style');
  const drag = async () => {
    await other.scrollIntoViewIfNeeded();
    const box = await other.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
  };
  for (const action of [() => page.click('#cut-back'), () => page.click('#cut-forward'),
    () => list.last().click(), () => other.click(), () => other.press('ArrowRight'), drag, () => page.click('#delete-cut')]) {
    const count = messages.length;
    await action();
    expect(messages).toHaveLength(count + 1);
    expect(messages.at(-1)).toContain('Cancel to keep editing');
    await expect(time).toHaveValue('1.7');
    await expect(angle).toHaveValue('0');
    await expect(other).toHaveAttribute('style', position);
    await expect(list.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(list).toHaveText(saved);
  }
  accept = true;
  await page.click('#cut-forward');
  await expect(time).toHaveValue('1.033');
  await expect(angle).toHaveValue('1');
  await page.click('#undo');
  await expect(list).toHaveText(saved);
  await list.first().click();
  await angle.selectOption('0');
  await page.click('#cut-editor button[type=submit]');
  await expect(list).toHaveCount(0);
  await page.click('#undo');
  await expect(list).toHaveText(saved);
  expect(messages).toHaveLength(8);
});
