export function appBase(value = '/') {
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(value))
    throw new Error('PWA base must be an absolute local directory path');
  return value;
}
export function cachePrefix(base: string) {
  return 'jerklog-pwa-' + encodeURIComponent(appBase(base)) + '-';
}
export function publicResource(url: URL, scope: URL): boolean {
  if (
    url.origin !== scope.origin ||
    url.search ||
    url.hash ||
    !url.pathname.startsWith(scope.pathname)
  )
    return false;
  const path = url.pathname.slice(scope.pathname.length);
  return (
    path === 'index.html' ||
    path === 'manifest.webmanifest' ||
    /^icons\/(?:icon-192|icon-512|maskable-512|apple-touch-icon)\.png$/.test(
      path,
    ) ||
    path === 'icons/mark.svg' ||
    /^assets\/[A-Za-z0-9_-]+\.(?:js|css)$/.test(path)
  );
}
export function appNavigation(url: URL, scope: URL): boolean {
  return (
    url.origin === scope.origin &&
    !url.search &&
    (url.pathname === scope.pathname ||
      url.pathname === scope.pathname + 'index.html')
  );
}
export function manifestFor(base: string) {
  base = appBase(base);
  return {
    id: base,
    name: 'JerkLog',
    short_name: 'JerkLog',
    description: '本地优先的习惯、训练与饮食记录。',
    lang: 'zh-CN',
    theme_color: '#111017',
    background_color: '#111017',
    display: 'standalone' as const,
    start_url: base + '#/',
    scope: base,
    icons: [
      {
        src: base + 'icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: base + 'icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: base + 'icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
