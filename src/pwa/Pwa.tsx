import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { iosDevice, pwa } from './runtime';
function usePwa() {
  return useSyncExternalStore(pwa.subscribe, pwa.snapshot);
}
function UpdateDialog({ close }: { close: () => void }) {
  const state = usePwa();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.showModal();
    title.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      className="backup-dialog"
      aria-labelledby="pwa-update-title"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy && !state.switching) close();
      }}
    >
      <h2 id="pwa-update-title" ref={title} tabIndex={-1}>
        安全更新软件
      </h2>
      <p>
        请先保存所有表单，完成或放弃未结束的训练，等待备份和数据操作完成，并关闭其他
        JerkLog 标签页/独立窗口。
      </p>
      <p>
        应用不能确认每项草稿是否已保存。确认后将切换版本并重新载入，本页未保存输入会丢失。现有数据库和已保存记录不会因软件更新而清空。
      </p>
      <label className="backup-consent">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={busy}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        我已保存需要保留的输入、完成数据操作并关闭其他 JerkLog 窗口
      </label>
      <div className="button-row">
        <button
          className="primary"
          disabled={!confirmed || busy || state.switching}
          onClick={() => {
            setBusy(true);
            void pwa.update(confirmed).finally(() => setBusy(false));
          }}
        >
          确认更新并重新载入
        </button>
        <button disabled={busy || state.switching} onClick={close}>
          稍后
        </button>
      </div>
      {state.message && (
        <p role={state.failed ? 'alert' : 'status'}>{state.message}</p>
      )}
    </dialog>
  );
}
export function PwaBanner() {
  const state = usePwa();
  const [dialog, setDialog] = useState(false);
  return (
    <>
      <div className="pwa-network" role="status">
        {state.online
          ? '网络状态：在线（不代表服务可达）'
          : '网络状态：离线，本地记录仍可使用'}
        <span>
          {state.ready ? '离线资源已准备完成' : '离线资源尚未确认准备完成'}
        </span>
      </div>
      {state.waiting && !state.deferred && (
        <section className="pwa-update notice" aria-label="软件更新">
          <p>新版本可用。当前页面可继续使用，请保存内容后再更新。</p>
          <div className="button-row">
            <button onClick={() => setDialog(true)}>更新软件</button>
            <button onClick={() => pwa.later()}>稍后提醒</button>
          </div>
        </section>
      )}
      {dialog && (
        <UpdateDialog
          close={() => {
            setDialog(false);
            pwa.later();
          }}
        />
      )}
      {state.switching && (
        <div className="pwa-switching" role="alert">
          <h2>正在切换软件版本</h2>
          <p>{state.message}</p>
          {state.failed && (
            <button onClick={() => location.reload()}>重新载入新版本</button>
          )}
        </div>
      )}
    </>
  );
}
export function PwaSettings() {
  const state = usePwa();
  const [dialog, setDialog] = useState(false);
  const ios = iosDevice(
    navigator.userAgent,
    navigator.platform,
    navigator.maxTouchPoints,
  );
  return (
    <section className="card pwa-settings" aria-labelledby="pwa-settings-title">
      <h2 id="pwa-settings-title">安装与离线使用</h2>
      <p>
        软件版本：<span data-testid="app-build">{__APP_BUILD__}</span> · Phase
        3B
      </p>
      <p>
        {state.standalone
          ? '当前以独立窗口模式运行。'
          : '当前为浏览器页面。安装能力取决于浏览器和系统。'}
      </p>
      {state.installAvailable && (
        <button className="primary" onClick={() => void pwa.install()}>
          安装 JerkLog
        </button>
      )}
      {ios ? (
        <div>
          <h3>iOS 安装指引</h3>
          <p>
            在 Safari
            打开本页面，点“分享”，选择“添加到主屏幕”，再确认添加。若菜单不同，请查看当前系统/浏览器的选项。
          </p>
          <p>
            主屏幕应用与 Safari
            的存储行为可能因版本和安装方式不同；本项目尚未进行 iPhone
            真机验收，不承诺它们共享记录。切换前请先备份。
          </p>
        </div>
      ) : (
        <p>
          浏览器提供安装能力时才会出现安装按钮；也可查看地址栏或浏览器菜单。iOS
          用户请在 Safari 使用“分享 → 添加到主屏幕”。
        </p>
      )}
      <p>
        {!import.meta.env.PROD
          ? '开发模式默认不启用 Service Worker。'
          : !state.supported
            ? '当前环境不支持离线组件；请使用 HTTPS 或本地安全上下文。'
            : state.ready
              ? '已验证当前版本的公共资源可供离线启动。'
              : '首次需要联网并等待公共资源缓存完成；当前尚未确认可离线启动。'}
      </p>
      <p>
        网络状态只作提示。浏览器可能清理缓存或
        IndexedDB，不保证永久离线或永久保存。建议定期备份。离线时仍可记录、备份、恢复和清除。
      </p>
      <div className="button-row">
        <button
          disabled={!state.supported || state.switching}
          onClick={() => void pwa.check()}
        >
          检查软件更新
        </button>
        {state.waiting && (
          <button disabled={state.switching} onClick={() => setDialog(true)}>
            更新软件
          </button>
        )}
      </div>
      {state.message && (
        <p role={state.failed ? 'alert' : 'status'}>{state.message}</p>
      )}
      <details>
        <summary>数据、路径与版本说明</summary>
        <p>
          浏览器、协议、主机或端口变化可能导致原记录不可访问。从本地预览迁至
          GitHub Pages 前，应先导出明文备份，再在新地址手动恢复，不会自动迁移。
        </p>
        <p>
          同一 GitHub Pages 账号的不同路径可能共享 origin、IndexedDB
          和存储空间。Service Worker 的路径范围不是个人数据隔离；本项目保留
          JerkLog 数据库名称，避免擅自重命名丢失访问。
        </p>
        <p>
          缓存仅保存本应用的公共静态资源，不含私人记录或备份。清除用户数据不会从缓存恢复私人历史；明文备份和
          IndexedDB 均未加密，也不承诺取证级擦除。
        </p>
      </details>
      {dialog && <UpdateDialog close={() => setDialog(false)} />}
    </section>
  );
}
