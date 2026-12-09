import { preview } from 'vite';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
const variants = resolve('.pwa-work/builds');
if (JSON.parse(readFileSync('dist/manifest.webmanifest', 'utf8')).scope !== '/')
  throw new Error('Run npm run build before the root and Pages browser tests');
mkdirSync(variants, { recursive: true });
for (const label of ['a', 'b']) {
  const result = spawnSync(process.execPath, ['scripts/build.mjs'], {
    stdio: 'inherit',
    shell: false,
    env: {
      ...process.env,
      JERKLOG_BASE: '/JerkLog/',
      JERKLOG_BUILD_LABEL: label,
      JERKLOG_OUT_DIR: resolve(variants, label),
    },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const switchFile = resolve('.pwa-work/served-version');
writeFileSync(switchFile, 'a');
const pages = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://local');
    if (url.pathname === '/outside.html') {
      response.writeHead(200, {
        'content-type': 'text/html',
        'cache-control': 'no-store',
      });
      response.end('<h1>Unrelated application</h1>');
      return;
    }
    if (!url.pathname.startsWith('/JerkLog/')) {
      response.writeHead(404);
      response.end();
      return;
    }
    const dir = resolve(
      variants,
      readFileSync(switchFile, 'utf8').trim() === 'b' ? 'b' : 'a',
    );
    const path = resolve(
      dir,
      decodeURIComponent(url.pathname.slice('/JerkLog/'.length)) ||
        'index.html',
    );
    if (!path.startsWith(dir + sep)) {
      response.writeHead(404);
      response.end();
      return;
    }
    const types = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.css': 'text/css',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
      '.webmanifest': 'application/manifest+json',
    };
    if (!types[extname(path)]) {
      response.writeHead(404);
      response.end();
      return;
    }
    const content = await readFile(path);
    response.writeHead(200, {
      'content-type': types[extname(path)],
      'cache-control': 'no-store',
    });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => pages.listen(0, '127.0.0.1', resolve));
const pagesOrigin = 'http://127.0.0.1:' + pages.address().port;
const server = await preview({
  configFile: false,
  base: '/',
  preview: { host: '127.0.0.1', port: 0, strictPort: true },
});
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const child = spawn(
  process.execPath,
  ['node_modules/@playwright/test/cli.js', 'test', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    shell: false,
    env: {
      ...process.env,
      JERKLOG_E2E_ORIGIN: origin,
      JERKLOG_PWA_ORIGIN: pagesOrigin,
    },
  },
);
const code = await new Promise((resolve) => {
  child.once('exit', (code) => resolve(code ?? 1));
  child.once('error', () => resolve(1));
});
server.httpServer.closeAllConnections();
pages.closeAllConnections();
await Promise.all([
  new Promise((resolve) => server.httpServer.close(resolve)),
  new Promise((resolve) => pages.close(resolve)),
]);
process.exitCode = code;
