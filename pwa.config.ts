import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { appBase, manifestFor } from './src/pwa/policy.ts';
import type { VitePWAOptions } from 'vite-plugin-pwa';
export const base = appBase(process.env.JERKLOG_BASE ?? '/');
const hash = createHash('sha256');
function fingerprint(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) fingerprint(path);
    else {
      hash.update(path);
      hash.update(readFileSync(path));
    }
  }
}
fingerprint('src');
fingerprint('public');
for (const path of ['vite.config.ts', 'pwa.config.ts', 'package-lock.json'])
  hash.update(readFileSync(path));
hash.update(base);
hash.update(process.env.JERKLOG_BUILD_LABEL ?? '');
export const buildId = hash.digest('hex').slice(0, 16);
export const pwaOptions: Partial<VitePWAOptions> = {
  strategies: 'injectManifest' as const,
  srcDir: 'src/pwa',
  filename: 'sw.ts',
  injectRegister: false as const,
  registerType: 'prompt' as const,
  scope: base,
  base,
  manifest: manifestFor(base),
  devOptions: { enabled: false },
  includeManifestIcons: false,
  injectManifest: {
    globPatterns: ['index.html', 'assets/**/*.{js,css}', 'icons/*.{png,svg}'],
    globIgnores: ['**/sw.js', '**/*.map'],
    maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
    manifestTransforms: [
      async (entries) => ({
        // A distinct cache per content-fingerprinted build; no revision query strings.
        manifest: entries.map((entry) => ({ ...entry, revision: null })),
        warnings: [],
      }),
    ],
  },
};
