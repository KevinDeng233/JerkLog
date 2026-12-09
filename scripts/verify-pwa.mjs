import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { manifestFor, publicResource, appBase } from '../src/pwa/policy.ts';
const dir = resolve(process.env.JERKLOG_OUT_DIR ?? 'dist');
const base = appBase(process.env.JERKLOG_BASE ?? '/');
const manifest = JSON.parse(
  readFileSync(join(dir, 'manifest.webmanifest'), 'utf8'),
);
for (const [key, value] of Object.entries(manifestFor(base)))
  assert.deepEqual(manifest[key], value);
for (const [file, size] of [
  ['icon-192', 192],
  ['icon-512', 512],
  ['maskable-512', 512],
  ['apple-touch-icon', 180],
]) {
  const png = readFileSync(join(dir, 'icons', file + '.png'));
  assert.equal(png.readUInt32BE(16), size);
  assert.equal(png.readUInt32BE(20), size);
}
const html = readFileSync(join(dir, 'index.html'), 'utf8');
assert(html.includes('href="' + base + 'manifest.webmanifest"'));
assert(html.includes('href="' + base + 'icons/apple-touch-icon.png"'));
const worker = readFileSync(join(dir, 'sw.js'), 'utf8');
assert(!worker.includes('__APP_BUILD__'));
const entries = JSON.parse(
  worker.match(/\[\{"(?:url|revision)":[\s\S]*?\}\]/)?.[0] ?? 'null',
);
assert(entries?.length > 0);
const scope = new URL('https://build.example' + base);
assert(
  entries.every((entry) => publicResource(new URL(entry.url, scope), scope)),
);
for (const file of readdirSync(join(dir, 'assets')))
  if (/\.(js|css)$/.test(file))
    assert(entries.some((entry) => entry.url === 'assets/' + file));
process.stdout.write(
  'PWA build verification passed: manifest, icons, paths and public precache whitelist.\n',
);
