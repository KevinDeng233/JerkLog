import { testOrigin, publicWorkerRequest } from './origin';
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { syntheticBackup } from '../fixtures/backup';
import {
  backupTables,
  canonical,
  parseBackup,
  MAX_BACKUP_BYTES,
  type Backup,
} from '../../src/services/backup/format';
test.use({ timezoneId: 'Asia/Shanghai', actionTimeout: 5000, trace: 'off' });

const unexpected = new WeakMap<BrowserContext, string[]>();
test.beforeEach(async ({ context }) => {
  const host = 'gc.kis.v2.scr.kaspersky-labs.com';
  await context.route('**://' + host + '/**', (route) => route.abort());
  const requests: string[] = [];
  unexpected.set(context, requests);
  context.on('request', (request) => {
    if (publicWorkerRequest(request)) return;
    const url = new URL(request.url());
    if (url.hostname === host || url.protocol === 'blob:') return;
    if (
      url.origin !== testOrigin ||
      request.method() !== 'GET' ||
      ['fetch', 'xhr', 'websocket', 'eventsource'].includes(
        request.resourceType(),
      ) ||
      url.search
    )
      requests.push(request.resourceType());
  });
});
test.afterEach(async ({ context }) => {
  expect(unexpected.get(context)).toEqual([]);
});
async function settings(page: Page) {
  await page.goto('/#/settings');
  await expect(
    page.getByRole('heading', { name: '数据备份与隐私管理', exact: true }),
  ).toBeVisible();
}
async function seed(page: Page) {
  await settings(page);
  await page.evaluate(async (data) => {
    const opening = indexedDB.open('JerkLog');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(new Error('open failed'));
    });
    const tx = db.transaction(Array.from(db.objectStoreNames), 'readwrite');
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error('seed failed'));
      tx.onabort = () => reject(new Error('seed aborted'));
    });
    for (const name of Array.from(db.objectStoreNames))
      tx.objectStore(name).clear();
    for (const [name, rows] of Object.entries(data))
      for (const row of rows) tx.objectStore(name).add(row);
    await done;
    db.close();
    const other = indexedDB.open('JerkLogTest-Unrelated', 1);
    other.onupgradeneeded = () => other.result.createObjectStore('keep');
    const unrelated = await new Promise<IDBDatabase>((resolve) => {
      other.onsuccess = () => resolve(other.result);
    });
    const write = unrelated.transaction('keep', 'readwrite');
    write.objectStore('keep').put('synthetic', 'keep');
    await new Promise<void>((resolve) => {
      write.oncomplete = () => resolve();
    });
    unrelated.close();
  }, syntheticBackup().data);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
}
async function dump(page: Page) {
  return canonical(
    await page.evaluate(async () => {
      const request = indexedDB.open('JerkLog');
      const db = await new Promise<IDBDatabase>((resolve) => {
        request.onsuccess = () => resolve(request.result);
      });
      const names = Array.from(db.objectStoreNames);
      const tx = db.transaction(names, 'readonly');
      const all = await Promise.all(
        names.map(
          (name) =>
            new Promise((resolve) => {
              const get = tx.objectStore(name).getAll();
              get.onsuccess = () => resolve([name, get.result]);
            }),
        ),
      );
      db.close();
      return all;
    }),
  );
}
async function business(page: Page) {
  return await page.evaluate(
    async (tables) => {
      const request = indexedDB.open('JerkLog');
      const db = await new Promise<IDBDatabase>((resolve) => {
        request.onsuccess = () => resolve(request.result);
      });
      const tx = db.transaction(tables, 'readonly');
      const all = await Promise.all(
        tables.map(
          (name) =>
            new Promise<[string, unknown[]]>((resolve) => {
              const get = tx.objectStore(name).getAll();
              get.onsuccess = () => resolve([name, get.result]);
            }),
        ),
      );
      db.close();
      return Object.fromEntries(all);
    },
    [...backupTables],
  );
}
async function upload(page: Page, input: Backup | string) {
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  await page.getByLabel('选择本地 JSON 备份', { exact: true }).setInputFiles({
    name: 'synthetic.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
}
async function addHabit(page: Page) {
  await page.goto('/#/habits');
  await page.getByRole('button', { name: /^记录一次/ }).click();
  await expect(
    page.getByRole('status').filter({ hasText: '已记录到本机。' }),
  ).toBeVisible();
}
test('export consent, complete round-trip, cancellation, snapshots and cross-tab stale state', async ({
  page,
  context,
}) => {
  await seed(page);
  const before = await dump(page);
  const button = page.getByRole('button', {
    name: '导出 JSON 备份',
    exact: true,
  });
  await button.click();
  const exporting = page.getByRole('dialog', {
    name: '导出明文备份',
    exact: true,
  });
  await expect(
    exporting.getByRole('button', { name: '生成本地备份', exact: true }),
  ).toBeDisabled();
  await exporting.getByRole('button', { name: '取消', exact: true }).click();
  await expect(button).toBeFocused();
  expect((await dump(page)) === before).toBe(true);
  await button.click();
  await exporting.getByRole('checkbox').check();
  const downloadPromise = page.waitForEvent('download');
  await exporting
    .getByRole('button', { name: '生成本地备份', exact: true })
    .click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error('Download not available');
  const raw = await readFile(path, 'utf8');
  const backup = parseBackup(raw);
  expect(canonical(backup.data) === canonical(syntheticBackup().data)).toBe(
    true,
  );
  await exporting.getByRole('button', { name: '取消', exact: true }).click();
  await addHabit(page);
  await settings(page);
  await upload(page, raw);
  const dialog = page.getByRole('dialog', {
    name: '确认整库替换恢复',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: '替换全部数据', exact: true }),
  ).toBeDisabled();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  expect((await business(page)).habitEntries.length).toBe(2);
  const other = await context.newPage();
  await other.goto('/#/habits');
  await expect(other.getByRole('button', { name: /^记录一次/ })).toBeEnabled();
  await upload(page, raw);
  await dialog.getByLabel('输入 RESTORE 确认', { exact: true }).fill('RESTORE');
  await Promise.all([
    page.waitForEvent('load'),
    dialog
      .getByRole('button', { name: '替换全部数据', exact: true })
      .evaluate((button) => {
        (button as HTMLButtonElement).click();
        (button as HTMLButtonElement).click();
      }),
  ]);
  await expect(
    page.getByRole('heading', { name: '数据备份与隐私管理', exact: true }),
  ).toBeVisible();
  expect(canonical(await business(page)) === canonical(backup.data)).toBe(true);
  await expect(
    other.getByRole('heading', { name: '本地数据已恢复或清除', exact: true }),
  ).toBeVisible();
  await expect(other.getByRole('button', { name: /^记录一次/ })).toHaveCount(0);
  await other
    .getByRole('button', { name: '重新载入最新数据', exact: true })
    .click();
  await expect(other.getByRole('button', { name: /^记录一次/ })).toBeEnabled();
  await page.reload();
  expect(canonical(await business(page)) === canonical(backup.data)).toBe(true);
  await page.goto('/#/nutrition');
  await expect(
    page.getByRole('heading', { name: '吃得明白，记录简单。', exact: true }),
  ).toBeVisible();
  await page.getByLabel('查看饮食日期', { exact: true }).fill('2026-11-20');
  await expect(
    page.getByRole('region', { name: '午餐记录', exact: true }),
  ).toContainText('历史食品名');
  await page.goto('/#/training');
  await page.getByRole('tab', { name: '历史 History', exact: true }).click();
  await expect(
    page.getByText('历史计划名 / 历史日程名', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('已删动作快照', { exact: true })).toBeVisible();
  await other.close();
});
test('clear cancellation, exact confirmation, default settings, unrelated app preservation and fresh use', async ({
  page,
  context,
}) => {
  await seed(page);
  const before = await dump(page);
  const other = await context.newPage();
  await other.goto('/#/nutrition');
  await expect(
    other.getByRole('button', { name: '添加食物', exact: true }),
  ).toBeEnabled();
  // Visiting Nutrition legitimately seeds public foods; take the updated baseline.
  const baseline = await dump(page);
  await page
    .getByRole('button', { name: '清除全部用户数据', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: '确认清除全部用户数据',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('输入 DELETE 确认', { exact: true }).fill('delete');
  await expect(
    dialog.getByRole('button', { name: '永久清除全部用户数据', exact: true }),
  ).toBeDisabled();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  expect((await dump(page)) === baseline).toBe(true);
  expect(before.length > 0).toBe(true);
  await page
    .getByRole('button', { name: '清除全部用户数据', exact: true })
    .click();
  await dialog.getByLabel('输入 DELETE 确认', { exact: true }).fill('DELETE');
  await page.screenshot({
    path: test.info().outputPath('privacy-clear-light.png'),
    fullPage: true,
  });
  await Promise.all([
    page.waitForEvent('load'),
    dialog
      .getByRole('button', { name: '永久清除全部用户数据', exact: true })
      .click(),
  ]);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const after = await business(page);
  expect(Object.values(after).every((rows) => rows.length === 0)).toBe(true);
  await expect(
    other.getByRole('heading', { name: '本地数据已恢复或清除', exact: true }),
  ).toBeVisible();
  const unrelated = await page.evaluate(async () => {
    const request = indexedDB.open('JerkLogTest-Unrelated');
    const db = await new Promise<IDBDatabase>((resolve) => {
      request.onsuccess = () => resolve(request.result);
    });
    const get = db
      .transaction('keep', 'readonly')
      .objectStore('keep')
      .get('keep');
    const value = await new Promise((resolve) => {
      get.onsuccess = () => resolve(get.result);
    });
    db.close();
    return value === 'synthetic';
  });
  expect(unrelated).toBe(true);
  await page.reload();
  expect(
    Object.values(await business(page)).every((rows) => rows.length === 0),
  ).toBe(true);
  await addHabit(page);
  await page.goto('/#/nutrition');
  await page.getByRole('button', { name: '添加食物', exact: true }).click();
  const food = page.getByRole('dialog', { name: '添加食物', exact: true });
  await food
    .getByRole('combobox', { name: '选择食品', exact: true })
    .selectOption('usda:168878');
  await food.getByLabel('食用数量', { exact: true }).fill('100');
  await food.getByRole('button', { name: '保存饮食记录', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: '热量总计', exact: true })
      .locator('strong'),
  ).toHaveText('130.0 kcal');
  await page.goto('/#/training');
  await page.getByRole('button', { name: '开始训练', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '暂停训练', exact: true }),
  ).toBeVisible();
  const current = await business(page);
  expect(current.habitEntries.length).toBe(1);
  expect(current.mealEntries.length).toBe(1);
  expect(current.workoutSessions.length).toBe(1);
  expect(current.foods.length).toBe(6);
  expect(current.exercises.length).toBe(13);
  await other.close();
});
test('malformed, oversized and invalid-reference files do not write; valid text stays escaped', async ({
  page,
}) => {
  await seed(page);
  const before = await dump(page);
  await upload(page, '{');
  await expect(page.getByRole('alert')).toContainText('备份结构或数据无效');
  expect((await dump(page)) === before).toBe(true);
  const bad = syntheticBackup();
  bad.data.workoutSets[0].sessionId = 'absent';
  await upload(page, bad);
  await expect(page.getByRole('alert')).toContainText('备份结构或数据无效');
  expect((await dump(page)) === before).toBe(true);
  await page.getByLabel('选择本地 JSON 备份', { exact: true }).setInputFiles({
    name: 'synthetic.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(MAX_BACKUP_BYTES + 1, 32),
  });
  await expect(page.getByRole('alert')).toContainText('5 MiB');
  expect((await dump(page)) === before).toBe(true);
  const valid = syntheticBackup();
  const html = '<img src=x onerror=alert(1)>';
  (
    valid.data.mealEntries[0].nutritionSnapshot as Record<string, unknown>
  ).foodName = html;
  await upload(page, valid);
  const dialog = page.getByRole('dialog', {
    name: '确认整库替换恢复',
    exact: true,
  });
  await dialog.getByLabel('输入 RESTORE 确认', { exact: true }).fill('RESTORE');
  await Promise.all([
    page.waitForEvent('load'),
    dialog.getByRole('button', { name: '替换全部数据', exact: true }).click(),
  ]);
  await page.goto('/#/nutrition');
  await page.getByLabel('查看饮食日期', { exact: true }).fill('2026-11-20');
  await expect(page.getByText(html, { exact: true })).toBeVisible();
  await expect(page.locator('.meal-row img')).toHaveCount(0);
});
test('new records in another tab invalidate both restore and clear previews', async ({
  page,
  context,
}) => {
  await seed(page);
  const other = await context.newPage();
  await other.clock.setFixedTime(new Date('2026-12-09T12:00:00Z'));
  for (const kind of ['restore', 'clear'] as const) {
    if (kind === 'restore') await upload(page, syntheticBackup());
    else
      await page
        .getByRole('button', { name: '清除全部用户数据', exact: true })
        .click();
    const dialog = page.getByRole('dialog', {
      name: kind === 'restore' ? '确认整库替换恢复' : '确认清除全部用户数据',
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await other.clock.setFixedTime(
      new Date(
        kind === 'restore' ? '2026-12-09T12:01:00Z' : '2026-12-09T12:02:00Z',
      ),
    );
    await addHabit(other);
    const before = await dump(page);
    await dialog
      .getByLabel(
        kind === 'restore' ? '输入 RESTORE 确认' : '输入 DELETE 确认',
        { exact: true },
      )
      .fill(kind === 'restore' ? 'RESTORE' : 'DELETE');
    await dialog
      .getByRole('button', {
        name: kind === 'restore' ? '替换全部数据' : '永久清除全部用户数据',
        exact: true,
      })
      .click();
    await expect(dialog.getByRole('alert')).toContainText(
      '预览后本地数据已变化',
    );
    expect((await dump(page)) === before).toBe(true);
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
  }
  expect((await business(page)).habitEntries.length).toBe(3);
  await other.close();
});
test('mid-restore write failure rolls back every table and displays only a safe error', async ({
  page,
}) => {
  await seed(page);
  const before = await dump(page);
  await upload(page, syntheticBackup());
  const dialog = page.getByRole('dialog', {
    name: '确认整库替换恢复',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value, key) {
      if (this.name === 'mealEntries')
        throw new DOMException('PRIVATE_TEST_ERROR', 'QuotaExceededError');
      return original.call(this, value, key);
    };
  });
  await dialog.getByLabel('输入 RESTORE 确认', { exact: true }).fill('RESTORE');
  await dialog
    .getByRole('button', { name: '替换全部数据', exact: true })
    .click();
  await expect(dialog.getByRole('alert')).toContainText('本地数据操作失败');
  await expect(dialog.getByRole('alert')).not.toContainText(
    'PRIVATE_TEST_ERROR',
  );
  expect((await dump(page)) === before).toBe(true);
  await page.reload();
  expect((await dump(page)) === before).toBe(true);
  await upload(page, syntheticBackup());
  await dialog.getByLabel('输入 RESTORE 确认', { exact: true }).fill('RESTORE');
  await Promise.all([
    page.waitForEvent('load'),
    dialog.getByRole('button', { name: '替换全部数据', exact: true }).click(),
  ]);
  expect(
    canonical(await business(page)) === canonical(syntheticBackup().data),
  ).toBe(true);
});
