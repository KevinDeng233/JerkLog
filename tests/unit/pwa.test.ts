import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  appBase,
  manifestFor,
  publicResource,
  appNavigation,
  cachePrefix,
} from '../../src/pwa/policy';
import {
  operation,
  beginOperation,
  lockForUpdate,
  pendingOperations,
} from '../../src/lib/operations';
import { iosDevice, workerMessage, pwa } from '../../src/pwa/runtime';
afterEach(() => {
  vi.unstubAllGlobals();
});
it.each(['/', '/JerkLog/'])(
  'keeps manifest identity, launch URL, icons and scope aligned at %s',
  (base) => {
    const manifest = manifestFor(base);
    expect(manifest.id).toBe(base);
    expect(manifest.scope).toBe(base);
    expect(manifest.start_url).toBe(base + '#/');
    expect(manifest.display).toBe('standalone');
    expect(
      manifest.icons.every((icon) => icon.src.startsWith(base + 'icons/')),
    ).toBe(true);
    expect(cachePrefix(base)).not.toBe(cachePrefix('/Other/'));
  },
);
it.each([
  './',
  '//',
  '/../',
  '/JerkLog',
  'https://external/',
  '/JerkLog/?x',
  '/a%2fb/',
])('rejects unsafe or ambiguous base %s', (base) => {
  expect(() => appBase(base)).toThrow();
});
it.each([
  'index.html',
  'manifest.webmanifest',
  'assets/index-abcdef.js',
  'assets/style-123.css',
  'icons/apple-touch-icon.png',
])('allows exact public resource %s', (path) => {
  expect(
    publicResource(
      new URL('https://app.example/JerkLog/' + path),
      new URL('https://app.example/JerkLog/'),
    ),
  ).toBe(true);
});
it.each([
  'https://external.test/JerkLog/index.html',
  'https://app.example/Other/index.html',
  'https://app.example/JerkLog/api',
  'https://app.example/JerkLog/backup.json',
  'https://app.example/JerkLog/assets/a.js?private=1',
  'https://app.example/JerkLog/#/nutrition',
])('excludes non-public URL %s', (url) => {
  expect(
    publicResource(new URL(url), new URL('https://app.example/JerkLog/')),
  ).toBe(false);
});
it('limits navigation fallback to the HashRouter shell, never API/other applications', () => {
  const scope = new URL('https://example.test/JerkLog/');
  expect(appNavigation(new URL(scope.href + '#/training'), scope)).toBe(true);
  for (const path of [
    '/Other/',
    '/JerkLog/api',
    '/JerkLog/missing.js',
    '/JerkLog/?private=1',
  ])
    expect(appNavigation(new URL(path, scope), scope)).toBe(false);
});
it.each([
  ['icon-192', 192],
  ['icon-512', 512],
  ['maskable-512', 512],
  ['apple-touch-icon', 180],
])('ships actual PNG dimensions for %s', (name, size) => {
  const png = readFileSync('public/icons/' + name + '.png');
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.readUInt32BE(16)).toBe(size);
  expect(png.readUInt32BE(20)).toBe(size);
});
it('blocks version switching during operations and always releases failed operation counts', async () => {
  const finish = beginOperation();
  expect(pendingOperations()).toBe(1);
  expect(() => lockForUpdate()).toThrow('正在执行');
  finish();
  finish();
  expect(pendingOperations()).toBe(0);
  const release = lockForUpdate();
  await expect(operation(async () => 1)).rejects.toThrow('切换');
  release();
  await expect(
    operation(async () => {
      throw new Error('synthetic');
    }),
  ).rejects.toThrow();
  expect(pendingOperations()).toBe(0);
});
it('handles offline update failure without switching or clearing data', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  const before = pwa.snapshot();
  await pwa.update(false);
  expect(pwa.snapshot()).toBe(before);
  await pwa.update(true);
  expect(pwa.snapshot().failed).toBe(true);
  expect(pwa.snapshot().switching).toBe(false);
  expect(pendingOperations()).toBe(0);
});
it('handles failed worker messaging without an unhandled raw exception', async () => {
  await expect(
    workerMessage(
      {
        postMessage() {
          throw new Error('synthetic');
        },
      } as unknown as ServiceWorker,
      { type: 'STATUS' },
      20,
    ),
  ).rejects.toThrow('unavailable');
  await expect(
    workerMessage(
      { postMessage() {} } as unknown as ServiceWorker,
      { type: 'STATUS' },
      10,
    ),
  ).rejects.toThrow('timeout');
});
it('offers iOS guidance without claiming other browsers support the install event', () => {
  expect(iosDevice('iPhone', 'iPhone', 1)).toBe(true);
  expect(iosDevice('desktop', 'MacIntel', 5)).toBe(true);
  expect(iosDevice('desktop', 'Win32', 0)).toBe(false);
});
