export const testOrigin =
  process.env.JERKLOG_E2E_ORIGIN ?? 'http://127.0.0.1:4173';
import type { Request } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { publicResource } from '../../src/pwa/policy';
const workerSource = readFileSync('dist/sw.js', 'utf8');
const declared = JSON.parse(
  workerSource.match(/\[\{"(?:url|revision)":[\s\S]*?\}\]/)?.[0] ?? '[]',
) as { url: string }[];
const declaredURLs = new Set(
  declared.map((entry) => new URL(entry.url, testOrigin + '/').href),
);
export function publicWorkerRequest(request: Request) {
  return (
    !!request.serviceWorker() &&
    request.method() === 'GET' &&
    declaredURLs.has(request.url()) &&
    publicResource(new URL(request.url()), new URL(testOrigin + '/'))
  );
}
