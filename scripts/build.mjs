import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const temporary = resolve('.pwa-work/tmp');
mkdirSync(temporary, { recursive: true });
const env = {
  ...process.env,
  TEMP: temporary,
  TMP: temporary,
  TMPDIR: temporary,
  ...(process.argv.includes('--pages') ? { JERKLOG_BASE: '/JerkLog/' } : {}),
};
for (const args of [
  ['node_modules/typescript/bin/tsc', '--noEmit'],
  ['node_modules/vite/bin/vite.js', 'build', '--configLoader', 'native'],
  ['scripts/verify-pwa.mjs'],
]) {
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    shell: false,
    env,
  });
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    break;
  }
}
