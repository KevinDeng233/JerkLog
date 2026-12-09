import {
  test,
  expect,
  chromium,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, sep } from 'node:path';
import { testOrigin } from './origin';
import { publicResource } from '../../src/pwa/policy';
import { canonical } from '../../src/services/backup/format';
import { syntheticBackup } from '../fixtures/backup';
const pagesOrigin = process.env.JERKLOG_PWA_ORIGIN!;
const switchFile = resolve('.pwa-work/served-version');
test.use({ timezoneId: 'Asia/Shanghai', actionTimeout: 7000 });
test.setTimeout(90000);
async function protect(context: BrowserContext, origin: string, base: string) {
  const unexpected: string[] = [];
  await context.route('**://gc.kis.v2.scr.kaspersky-labs.com/**', (route) =>
    route.abort(),
  );
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.hostname === 'gc.kis.v2.scr.kaspersky-labs.com' ||
      url.protocol === 'blob:'
    )
      return;
    const scope = new URL(origin + base);
    const workerPublic =
      !!request.serviceWorker() && publicResource(url, scope);
    if (
      url.origin !== origin ||
      request.method() !== 'GET' ||
      url.search ||
      (['fetch', 'xhr', 'websocket', 'eventsource'].includes(
        request.resourceType(),
      ) &&
        !workerPublic)
    )
      unexpected.push(request.resourceType());
  });
  return unexpected;
}
async function prepared(page: Page, url: string) {
  await page.goto(url);
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
      timeout: 10000,
    })
    .toBe(true);
  await expect(page.locator('.pwa-network')).toContainText(
    '离线资源已准备完成',
  );
}
async function dump(page: Page, dataOnly = false) {
  const data = await page.evaluate(async () => {
    const request = indexedDB.open('JerkLog');
    const db = await new Promise<IDBDatabase>((resolve) => {
      request.onsuccess = () => resolve(request.result);
    });
    const names = Array.from(db.objectStoreNames),
      tx = db.transaction(names, 'readonly');
    const rows = await Promise.all(
      names.map(
        (name) =>
          new Promise<[string, unknown[]]>((resolve) => {
            const req = tx.objectStore(name).getAll();
            req.onsuccess = () => resolve([name, req.result]);
          }),
      ),
    );
    db.close();
    return rows;
  });
  return canonical(
    dataOnly ? data.filter(([name]) => name !== 'privacyState') : data,
  );
}
async function cacheCheck(page: Page, origin: string, base: string) {
  const stored = await page.evaluate(async () => {
    const result: { name: string; urls: string[]; privateContent: boolean }[] =
      [];
    for (const name of await caches.keys()) {
      if (!name.startsWith('jerklog-pwa-')) continue;
      const cache = await caches.open(name),
        keys = await cache.keys();
      let privateContent = false;
      for (const key of keys)
        if (
          (await (await cache.match(key))!.text()).includes(
            'PWA_PRIVATE_SENTINEL',
          )
        )
          privateContent = true;
      result.push({ name, urls: keys.map((key) => key.url), privateContent });
    }
    return result;
  });
  expect(stored.length).toBeGreaterThan(0);
  for (const cache of stored) {
    expect(cache.privateContent).toBe(false);
    expect(cache.urls.length).toBe(9);
    expect(
      cache.urls.every((url) =>
        publicResource(new URL(url), new URL(origin + base)),
      ),
    ).toBe(true);
  }
}
async function recordFood(page: Page) {
  await page.getByRole('button', { name: '添加食物', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加食物', exact: true });
  await dialog
    .getByRole('combobox', { name: '选择食品', exact: true })
    .selectOption('usda:168878');
  await dialog.getByLabel('食用数量', { exact: true }).fill('100');
  await dialog
    .getByRole('button', { name: '保存饮食记录', exact: true })
    .click();
  await expect(
    page
      .getByRole('region', { name: '热量总计', exact: true })
      .locator('strong'),
  ).toHaveText('130.0 kcal');
}
test('production offline cold startup survives a persistent browser restart; offline CRUD, backup, restore and clear', async ({
  browserName,
}, info) => {
  expect(browserName).toBe('chromium');
  const parent = resolve(tmpdir());
  const profile = await mkdtemp(resolve(parent, 'jerklog-pwa-'));
  const options = {
    serviceWorkers: 'allow' as const,
    channel: 'chrome',
    headless: true,
    viewport: info.project.use.viewport ?? { width: 1280, height: 900 },
    timezoneId: 'Asia/Shanghai',
  };
  let context = await chromium.launchPersistentContext(profile, options);
  try {
    let requests = await protect(context, testOrigin, '/');
    let page = await context.newPage();
    await prepared(page, testOrigin + '/#/settings');
    await page.goto(testOrigin + '/#/habits');
    await page.getByRole('button', { name: '记录一次', exact: true }).click();
    await expect(page.locator('.record-list>li').first()).toBeVisible();
    await page.goto(testOrigin + '/#/training');
    await page.getByRole('button', { name: '开始训练', exact: true }).click();
    const current = page.locator('.current-session');
    await current.getByLabel('本组动作').selectOption('builtin:bench');
    await current.getByLabel('本组次数').fill('10');
    await current.getByLabel('本组重量（kg）').fill('20');
    await current
      .getByRole('button', { name: '保存训练组', exact: true })
      .click();
    await expect(current.locator('.record-list>li')).toHaveCount(1);
    await current.getByLabel('训练备注').fill('PWA_PRIVATE_SENTINEL');
    await current
      .getByRole('button', { name: '保存训练备注', exact: true })
      .click();
    await expect(
      page.getByRole('status').filter({ hasText: '训练备注已保存。' }),
    ).toBeVisible();
    await current
      .getByRole('button', { name: '暂停训练', exact: true })
      .click();
    await page.goto(testOrigin + '/#/nutrition');
    await recordFood(page);
    const baseline = await dump(page);
    expect(requests).toEqual([]);
    await context.close();
    context = await chromium.launchPersistentContext(profile, options);
    requests = await protect(context, testOrigin, '/');
    await context.setOffline(true);
    page = await context.newPage();
    const response = await page.goto(testOrigin + '/#/habits');
    expect(response?.fromServiceWorker()).toBe(true);
    await expect(
      page.getByRole('button', { name: '记录一次', exact: true }),
    ).toBeEnabled();
    expect((await dump(page)) === baseline).toBe(true);
    await expect(page.locator('.pwa-network')).toContainText('网络状态：离线');
    // Existing data remains editable/deletable without network.
    const habit = page.locator('.record-list>li').first();
    await habit.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByLabel('记录发生时间').fill('2026-11-20T12:30');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await page
      .locator('.record-list>li')
      .first()
      .getByRole('button', { name: '删除', exact: true })
      .click();
    await page.getByRole('button', { name: '记录一次', exact: true }).click();
    await page.goto(testOrigin + '/#/training');
    await page
      .getByRole('tab', { name: '当前训练 Current Session', exact: true })
      .click();
    await expect(page.locator('.current-session .record-list>li')).toHaveCount(
      1,
    );
    await page
      .locator('.current-session')
      .getByRole('button', { name: '恢复训练', exact: true })
      .click();
    await page
      .locator('.current-session .record-list>li')
      .first()
      .getByRole('button', { name: '编辑此组', exact: true })
      .click();
    await page.getByLabel('本组次数').fill('8');
    await page.getByRole('button', { name: '保存组修改', exact: true }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await page
      .locator('.current-session .record-list>li')
      .first()
      .getByRole('button', { name: '删除此组', exact: true })
      .click();
    await page.getByLabel('本组次数').fill('6');
    await page.getByLabel('本组重量（kg）').fill('10');
    await page.getByRole('button', { name: '保存训练组', exact: true }).click();
    await page.goto(testOrigin + '/#/nutrition');
    await page
      .getByRole('button', { name: '编辑饮食记录', exact: true })
      .click();
    await page.getByLabel('修改克数（g）', { exact: true }).fill('150');
    await page
      .getByRole('button', { name: '保存饮食修改', exact: true })
      .click();
    await expect(
      page
        .getByRole('region', { name: '热量总计', exact: true })
        .locator('strong'),
    ).toHaveText('195.0 kcal');
    page.once('dialog', (dialog) => dialog.accept());
    await page
      .getByRole('button', { name: '删除饮食记录', exact: true })
      .click();
    await recordFood(page);
    await page.goto(testOrigin + '/#/settings');
    const before = await dump(page, true);
    await page
      .getByRole('button', { name: '导出 JSON 备份', exact: true })
      .click();
    const exportDialog = page.getByRole('dialog', {
      name: '导出明文备份',
      exact: true,
    });
    await exportDialog.getByRole('checkbox').check();
    const downloading = page.waitForEvent('download');
    await exportDialog
      .getByRole('button', { name: '生成本地备份', exact: true })
      .click();
    const download = await downloading;
    const path = await download.path();
    if (!path) throw new Error('Download unavailable');
    const backup = await readFile(path, 'utf8');
    await exportDialog
      .getByRole('button', { name: '取消', exact: true })
      .click();
    const other = await context.newPage();
    await other.goto(testOrigin + '/#/settings');
    await page.getByLabel('选择本地 JSON 备份', { exact: true }).setInputFiles({
      name: 'synthetic.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backup),
    });
    const restore = page.getByRole('dialog', {
      name: '确认整库替换恢复',
      exact: true,
    });
    await restore
      .getByLabel('输入 RESTORE 确认', { exact: true })
      .fill('RESTORE');
    await Promise.all([
      page.waitForEvent('load'),
      restore
        .getByRole('button', { name: '替换全部数据', exact: true })
        .click(),
    ]);
    await expect(
      other.getByRole('heading', { name: '本地数据已恢复或清除', exact: true }),
    ).toBeVisible();
    await other.close();
    // Only privacy generation changes during a complete replacement.
    const restored = await dump(page, true);
    expect(restored === before).toBe(true);
    await cacheCheck(page, testOrigin, '/');
    await page
      .getByRole('button', { name: '清除全部用户数据', exact: true })
      .click();
    const clear = page.getByRole('dialog', {
      name: '确认清除全部用户数据',
      exact: true,
    });
    await clear.getByLabel('输入 DELETE 确认', { exact: true }).fill('DELETE');
    await Promise.all([
      page.waitForEvent('load'),
      clear
        .getByRole('button', { name: '永久清除全部用户数据', exact: true })
        .click(),
    ]);
    await page.close();
    page = await context.newPage();
    await page.goto(testOrigin + '/#/nutrition');
    await expect(
      page
        .getByRole('region', { name: '热量总计', exact: true })
        .locator('strong'),
    ).toHaveText('0.0 kcal');
    await page.goto(testOrigin + '/#/habits');
    await expect(page.locator('.record-list>li')).toHaveCount(0);
    await context.setOffline(false);
    await page.reload();
    await cacheCheck(page, testOrigin, '/');
    expect(requests).toEqual([]);
  } finally {
    await context.close();
    if (profile.startsWith(parent + sep))
      await rm(profile, { recursive: true, force: true });
  }
});
test('Pages subpath refresh/cold start and cache namespace do not capture other paths', async ({
  page,
  context,
}) => {
  await writeFile(switchFile, 'a');
  const requests = await protect(context, pagesOrigin, '/JerkLog/');
  await prepared(page, pagesOrigin + '/JerkLog/#/settings');
  expect(await page.locator('link[rel=manifest]').getAttribute('href')).toBe(
    '/JerkLog/manifest.webmanifest',
  );
  const manifest = JSON.parse(
    await readFile(resolve('.pwa-work/builds/a/manifest.webmanifest'), 'utf8'),
  );
  expect(manifest.scope).toBe('/JerkLog/');
  expect(manifest.id).toBe('/JerkLog/');
  const registration = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg?.scope;
  });
  expect(registration).toBe(pagesOrigin + '/JerkLog/');
  await page.evaluate(async () => {
    await caches.open('other-application-cache');
  });
  await page.reload();
  await context.setOffline(true);
  await page.close();
  const reopened = await context.newPage();
  expect(
    (
      await reopened.goto(pagesOrigin + '/JerkLog/#/training')
    )?.fromServiceWorker(),
  ).toBe(true);
  await expect(
    reopened.getByRole('button', { name: '开始训练', exact: true }),
  ).toBeEnabled();
  await cacheCheck(reopened, pagesOrigin, '/JerkLog/');
  await context.setOffline(false);
  const outside = await context.newPage();
  const response = await outside.goto(pagesOrigin + '/outside.html');
  expect(response?.fromServiceWorker()).toBe(false);
  expect(
    await outside.evaluate(() => navigator.serviceWorker.controller === null),
  ).toBe(true);
  await expect(
    outside.getByRole('heading', { name: 'Unrelated application' }),
  ).toBeVisible();
  await outside.close();
  expect(
    await reopened.evaluate(async () =>
      (await caches.keys()).includes('other-application-cache'),
    ),
  ).toBe(true);
  expect(requests).toEqual([]);
});
test('two actual builds defer safely, reject active training and other tabs, then switch without losing records', async ({
  page,
  context,
}) => {
  await writeFile(switchFile, 'a');
  const requests = await protect(context, pagesOrigin, '/JerkLog/');
  await prepared(page, pagesOrigin + '/JerkLog/#/settings');
  const oldBuild = await page.getByTestId('app-build').textContent();
  await page.goto(pagesOrigin + '/JerkLog/#/training');
  await page.getByRole('button', { name: '开始训练', exact: true }).click();
  const current = page.locator('.current-session');
  await current.getByLabel('本组动作').selectOption('builtin:bench');
  await current.getByLabel('本组次数').fill('10');
  await current.getByLabel('本组重量（kg）').fill('20');
  await current
    .getByRole('button', { name: '保存训练组', exact: true })
    .click();
  await current.getByLabel('训练备注').fill('PWA_PRIVATE_SENTINEL');
  const before = await dump(page);
  await writeFile(switchFile, 'b');
  // Trigger an actual service-worker script update, never a synthetic waiting event.
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });
  await expect(
    page.getByRole('region', { name: '软件更新', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '稍后提醒', exact: true }).click();
  await expect(current.getByLabel('训练备注')).toHaveValue(
    'PWA_PRIVATE_SENTINEL',
  );
  expect((await dump(page)) === before).toBe(true);
  await page.reload();
  await expect(
    page.getByRole('region', { name: '软件更新', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '更新软件', exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: '安全更新软件',
    exact: true,
  });
  await dialog.getByRole('checkbox').check();
  await dialog
    .getByRole('button', { name: '确认更新并重新载入', exact: true })
    .click();
  await expect(dialog.getByRole('alert')).toContainText('未完成或暂停');
  expect((await dump(page)) === before).toBe(true);
  await dialog.getByRole('button', { name: '稍后', exact: true }).click();
  await page
    .getByRole('tab', { name: '当前训练 Current Session', exact: true })
    .click();
  page.once('dialog', (dialog) => dialog.accept());
  await page
    .locator('.current-session')
    .getByRole('button', { name: '完成训练', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: '训练历史', exact: true }),
  ).toBeVisible();
  await page.goto(pagesOrigin + '/JerkLog/#/settings');
  const snapshot = await dump(page);
  await page.evaluate(async () => {
    await caches.open('other-app-update-cache');
  });
  const other = await context.newPage();
  await other.goto(pagesOrigin + '/JerkLog/#/settings');
  await page
    .locator('.pwa-settings')
    .getByRole('button', { name: '更新软件', exact: true })
    .click();
  await dialog.getByRole('checkbox').check();
  await dialog
    .getByRole('button', { name: '确认更新并重新载入', exact: true })
    .click();
  await expect(dialog.getByRole('alert')).toContainText('关闭其他');
  await context.setOffline(true);
  await dialog
    .getByRole('button', { name: '确认更新并重新载入', exact: true })
    .click();
  await expect(dialog.getByRole('alert')).toContainText('暂时无法切换');
  expect((await dump(page)) === snapshot).toBe(true);
  await other.close();
  await context.setOffline(false);
  await Promise.all([
    page.waitForEvent('load'),
    dialog
      .getByRole('button', { name: '确认更新并重新载入', exact: true })
      .click(),
  ]);
  await expect(page.getByTestId('app-build')).not.toHaveText(oldBuild!);
  await expect(page.locator('.pwa-network')).toContainText(
    '离线资源已准备完成',
  );
  expect((await dump(page)) === snapshot).toBe(true);
  await expect
    .poll(async () =>
      page.evaluate(
        async () =>
          (await caches.keys()).filter((n) => n.startsWith('jerklog-pwa-'))
            .length,
      ),
    )
    .toBe(1);
  expect(
    await page.evaluate(async () =>
      (await caches.keys()).includes('other-app-update-cache'),
    ),
  ).toBe(true);
  await cacheCheck(page, pagesOrigin, '/JerkLog/');
  expect(requests).toEqual([]);
});
test('an in-flight backup read blocks updating until it completes or is canceled', async ({
  page,
  context,
}) => {
  await writeFile(switchFile, 'a');
  const requests = await protect(context, pagesOrigin, '/JerkLog/');
  await prepared(page, pagesOrigin + '/JerkLog/#/settings');
  const before = await dump(page);
  await writeFile(switchFile, 'b');
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())!.update();
  });
  await expect(page.locator('.pwa-update')).toBeVisible();
  await page.evaluate(() => {
    const original = File.prototype.text;
    let release = () => {};
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.assign(window, { __releaseSyntheticFile: release });
    File.prototype.text = async function () {
      await wait;
      return original.call(this);
    };
  });
  await page.getByLabel('选择本地 JSON 备份', { exact: true }).setInputFiles({
    name: 'synthetic.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(syntheticBackup())),
  });
  await page
    .locator('.pwa-settings')
    .getByRole('button', { name: '更新软件', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: '安全更新软件',
    exact: true,
  });
  await expect(
    dialog.getByRole('button', { name: '确认更新并重新载入', exact: true }),
  ).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await dialog
    .getByRole('button', { name: '确认更新并重新载入', exact: true })
    .click();
  await expect(dialog.getByRole('alert')).toContainText('暂时无法切换');
  expect((await dump(page)) === before).toBe(true);
  await dialog.getByRole('button', { name: '稍后', exact: true }).click();
  await page.evaluate(() => {
    (
      window as unknown as { __releaseSyntheticFile: () => void }
    ).__releaseSyntheticFile();
  });
  const preview = page.getByRole('dialog', {
    name: '确认整库替换恢复',
    exact: true,
  });
  await preview.getByRole('button', { name: '取消', exact: true }).click();
  expect((await dump(page)) === before).toBe(true);
  expect(requests).toEqual([]);
});
test('iOS guidance and standalone layout are capability hints, not a claimed device installation', async ({
  page,
  context,
}) => {
  const requests = await protect(context, testOrigin, '/');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'iPhone Safari' });
    Object.defineProperty(navigator, 'platform', { value: 'iPhone' });
    Object.defineProperty(navigator, 'standalone', { value: true });
  });
  await prepared(page, testOrigin + '/#/settings');
  await expect(
    page.getByRole('heading', { name: 'iOS 安装指引', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.pwa-settings')).toContainText(
    '不承诺它们共享记录',
  );
  await expect(page.locator('.pwa-settings')).toContainText(
    '当前以独立窗口模式运行',
  );
  await expect(
    page.getByRole('button', { name: '安装 JerkLog', exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(requests).toEqual([]);
});

test('browser capability controls installation entry and iOS guidance stays honest', async ({
  page,
  context,
}) => {
  const requests = await protect(context, testOrigin, '/');
  await prepared(page, testOrigin + '/#/settings');
  await expect(
    page.getByRole('button', { name: '安装 JerkLog', exact: true }),
  ).toHaveCount(0);
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt');
    Object.assign(event, {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    dispatchEvent(event);
  });
  await page.getByRole('button', { name: '安装 JerkLog', exact: true }).click();
  await expect(page.locator('.pwa-settings')).toContainText('请以系统结果为准');
  await expect(page.locator('.pwa-settings')).not.toContainText('安装成功');
  expect(requests).toEqual([]);
});
