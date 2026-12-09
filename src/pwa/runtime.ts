import { lockForUpdate } from '../lib/operations';
import { db } from '../db/database';
export interface PwaState {
  ready: boolean;
  waiting: boolean;
  deferred: boolean;
  switching: boolean;
  online: boolean;
  supported: boolean;
  installAvailable: boolean;
  standalone: boolean;
  message: string;
  failed: boolean;
}
interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
interface WorkerStatus {
  build?: string;
  ready?: boolean;
  clients?: number;
  ok?: boolean;
}
export function workerMessage(
  worker: ServiceWorker,
  data: object,
  timeout = 8000,
): Promise<WorkerStatus> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error('Worker timeout'));
    }, timeout);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data as WorkerStatus);
    };
    try {
      worker.postMessage(data, [channel.port2]);
    } catch {
      clearTimeout(timer);
      channel.port1.close();
      reject(new Error('Worker unavailable'));
    }
  });
}
export function installedWindow() {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}
export function iosDevice(agent: string, platform: string, touches: number) {
  return (
    /iPhone|iPad|iPod/.test(agent) || (platform === 'MacIntel' && touches > 1)
  );
}
let state: PwaState = {
  ready: false,
  waiting: false,
  deferred: false,
  switching: false,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  supported: false,
  installAvailable: false,
  standalone: false,
  message: '',
  failed: false,
};
const listeners = new Set<() => void>();
let registration: ServiceWorkerRegistration | undefined;
let installEvent: InstallEvent | undefined;
let started = false;
let applying = false;
function set(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}
export const pwa = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  snapshot: () => state,
  later() {
    set({ deferred: true });
  },
  showUpdate() {
    set({ deferred: false });
  },
  async install() {
    const event = installEvent;
    if (!event) return;
    installEvent = undefined;
    set({ installAvailable: false, failed: false });
    try {
      await event.prompt();
      await event.userChoice;
      set({ message: '安装请求已交给浏览器，请以系统结果为准。' });
    } catch {
      set({
        failed: true,
        message: '浏览器未完成安装请求。可稍后再试或查看安装说明。',
      });
    }
  },
  async check() {
    if (!registration) {
      set({ failed: true, message: '离线组件尚未就绪，可稍后重试。' });
      return;
    }
    try {
      await registration.update();
      await status();
      set({
        failed: false,
        message: registration.waiting
          ? '新版本已下载，可稍后安全切换。'
          : '已检查软件更新。',
      });
    } catch {
      set({
        failed: true,
        message: '暂时无法检查更新；本地记录仍可使用，联网后可重试。',
      });
    }
  },
  async update(confirmed: boolean) {
    if (!confirmed || applying || state.switching) return;
    applying = true;
    let release: (() => void) | undefined;
    let activated = false;
    try {
      if (!navigator.onLine) throw new Error('Offline');
      release = lockForUpdate();
      if (
        (await db.workoutSessions
          .where('status')
          .anyOf('active', 'paused')
          .count()) > 0
      ) {
        release();
        release = undefined;
        set({
          failed: true,
          message: '仍有未完成或暂停的训练。请先完成或放弃训练，再更新。',
        });
        return;
      }
      if (!registration) throw new Error('Unavailable');
      // Real network update check; online is only a hint.
      await registration.update();
      const worker = registration.waiting ?? registration.active;
      if (!worker) throw new Error('Unavailable');
      const info = await workerMessage(worker, { type: 'STATUS' });
      if (info.clients !== 1) {
        release();
        release = undefined;
        set({
          failed: true,
          message: '请先保存并关闭其他 JerkLog 标签页或窗口，再尝试更新。',
        });
        return;
      }
      if (
        !info.ready ||
        (worker === registration.active && info.build === __APP_BUILD__)
      )
        throw new Error('Not ready');
      set({
        switching: true,
        failed: false,
        message: '正在安全切换软件版本，请等待…',
      });
      if (worker === registration.waiting) {
        const accepted = await workerMessage(worker, {
          type: 'ACTIVATE',
          confirmed: true,
        });
        if (!accepted.ok) throw new Error('Activation refused');
        await new Promise<void>((resolve, reject) => {
          if (worker.state === 'activated') {
            resolve();
            return;
          }
          const timer = setTimeout(
            () => reject(new Error('Activation timeout')),
            10000,
          );
          const changed = () => {
            if (worker.state === 'activated') {
              clearTimeout(timer);
              worker.removeEventListener('statechange', changed);
              resolve();
            }
            if (worker.state === 'redundant') {
              clearTimeout(timer);
              worker.removeEventListener('statechange', changed);
              reject(new Error('Activation failed'));
            }
          };
          worker.addEventListener('statechange', changed);
        });
      }
      activated = true;
      location.reload();
    } catch {
      if (activated)
        set({
          switching: true,
          failed: true,
          message: '新版本已激活，请确认内容已保存后重新载入。',
        });
      else {
        release?.();
        set({
          switching: false,
          failed: true,
          message: '暂时无法切换版本；当前数据未清除。请联网并完成操作后重试。',
        });
      }
    } finally {
      applying = false;
    }
  },
};
async function status() {
  const worker = registration?.active;
  if (!worker) return;
  const info = await workerMessage(worker, { type: 'STATUS' });
  set({
    ready: info.ready === true && info.build === __APP_BUILD__,
    waiting: !!registration?.waiting || info.build !== __APP_BUILD__,
  });
  if (info.ready && info.build === __APP_BUILD__)
    await workerMessage(worker, { type: 'TRIM', build: __APP_BUILD__ });
}
export function startPwa() {
  if (started) return;
  started = true;
  set({
    supported: 'serviceWorker' in navigator && window.isSecureContext,
    standalone: installedWindow(),
  });
  window.addEventListener('online', () => set({ online: true }));
  window.addEventListener('offline', () => set({ online: false }));
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installEvent = event as InstallEvent;
    if (typeof installEvent.prompt === 'function')
      set({ installAvailable: !installedWindow() });
  });
  window.addEventListener('appinstalled', () => {
    installEvent = undefined;
    set({ installAvailable: false, standalone: installedWindow() });
  });
  if (!import.meta.env.PROD || !state.supported) return;
  void navigator.serviceWorker
    .register(import.meta.env.BASE_URL + 'sw.js', {
      scope: import.meta.env.BASE_URL,
      updateViaCache: 'none',
    })
    .then((reg) => {
      registration = reg;
      if (reg.waiting) set({ waiting: true });
      const observe = () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (
            worker.state === 'installed' &&
            navigator.serviceWorker.controller
          )
            set({ waiting: true, deferred: false });
          if (worker.state === 'activated')
            void status().catch(() =>
              set({
                ready: false,
                failed: true,
                message: '离线资源尚未准备完成，可联网后检查更新。',
              }),
            );
        });
      };
      reg.addEventListener('updatefound', observe);
      observe();
      return status();
    })
    .catch(() =>
      set({
        failed: true,
        message:
          '离线组件暂不可用；请检查浏览器存储/安全上下文，本地数据不会自动清除。',
      }),
    );
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Never auto-reload: unrelated activation must not discard a draft.
    void status().catch(() => set({ ready: false }));
  });
}
