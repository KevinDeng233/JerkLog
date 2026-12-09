import { useEffect, useRef, useState } from 'react';
import {
  backups,
  type Preview,
  type Counts,
} from '../../services/backup/service';
import {
  readBackupFile,
  backupTables,
  type BackupTable,
} from '../../services/backup/format';
import { useAction } from '../../lib/useAction';

const labels: Record<BackupTable, string> = {
  habitEntries: '习惯记录',
  habitState: '习惯撤销与防重复状态',
  workoutPlans: '训练计划',
  planDays: '训练日程',
  exercises: '动作库（含内置）',
  workoutSessions: '训练日志与快照',
  workoutSets: '训练组',
  foods: '食品库（含内置）',
  mealEntries: '饮食记录与快照',
  nutritionGoals: '营养目标',
  nutritionPreferences: '饮食偏好与忌口',
  settings: '界面设置',
  trainingMeta: '训练目录与防重复状态',
  nutritionMeta: '食品目录与防重复状态',
};
function CountTable({
  current,
  incoming,
}: {
  current: Counts;
  incoming?: Counts;
}) {
  return (
    <div className="backup-table-scroll">
      <table className="backup-table">
        <caption>本机数据范围{incoming ? '与替换后的条数' : ''}</caption>
        <thead>
          <tr>
            <th scope="col">数据</th>
            <th scope="col">当前条数</th>
            {incoming && <th scope="col">恢复后条数</th>}
          </tr>
        </thead>
        <tbody>
          {backupTables.map((t) => (
            <tr key={t}>
              <th scope="row">{labels[t]}</th>
              <td>{current[t]}</td>
              {incoming && <td>{incoming[t]}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function ConfirmDialog({
  preview,
  onClose,
}: {
  preview: Preview;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [confirmation, setConfirmation] = useState('');
  const action = useAction();
  const word = preview.kind === 'restore' ? 'RESTORE' : 'DELETE';
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.showModal();
    heading.current?.focus({ preventScroll: true });
    if (dialog.current) dialog.current.scrollTop = 0;
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="backup-confirm-title"
      className="backup-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!action.busy) onClose();
      }}
    >
      <h2 ref={heading} tabIndex={-1} id="backup-confirm-title">
        {preview.kind === 'restore'
          ? '确认整库替换恢复'
          : '确认清除全部用户数据'}
      </h2>
      <p>
        请先导出当前数据。此操作不可撤销，将
        {preview.kind === 'restore' ? '替换' : '清除'}
        全部习惯、训练、饮食、快照、撤销状态和设置。
      </p>
      {preview.exportedAt && (
        <p>
          备份导出时间：
          <time dateTime={preview.exportedAt}>{preview.exportedAt}</time>（UTC）
        </p>
      )}
      <CountTable current={preview.current} incoming={preview.incoming} />
      <p className="muted">
        仅操作 JerkLog
        数据库，不清理整个站点或其他应用。完成后本页重新载入；其他标签页需重新载入才能继续。
        {preview.kind === 'clear'
          ? '设置恢复默认；内置目录可安全重建。'
          : '不合并数据，不重新计算历史快照。'}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await backups.commit(preview, confirmation);
            window.location.reload();
          }, '操作已完成，正在重新载入。');
        }}
      >
        <label>
          输入 {word} 确认
          <input
            autoComplete="off"
            spellCheck={false}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            disabled={action.busy}
          />
        </label>
        <div className="button-row">
          <button
            type="submit"
            className="danger"
            disabled={action.busy || confirmation !== word}
          >
            {preview.kind === 'restore'
              ? '替换全部数据'
              : '永久清除全部用户数据'}
          </button>
          <button type="button" disabled={action.busy} onClick={onClose}>
            取消
          </button>
        </div>
      </form>
      {action.feedback}
    </dialog>
  );
}
function ExportDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [consent, setConsent] = useState(false);
  const action = useAction();
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.showModal();
    heading.current?.focus({ preventScroll: true });
    if (dialog.current) dialog.current.scrollTop = 0;
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="backup-export-title"
      className="backup-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!action.busy) onClose();
      }}
    >
      <h2 ref={heading} tabIndex={-1} id="backup-export-title">
        导出明文备份
      </h2>
      <p>
        导出全部习惯、训练、饮食、自建/内置目录、历史快照、目标、偏好、设置和撤销/防重复状态。备份
        JSON
        未加密，任何拿到文件的人都能读取私人内容；请自行妥善保管。文件只在本机生成，不上传或自动分享。
      </p>
      <p>
        格式版本 1，数据库版本 5；最大 5 MiB、50,000
        条记录。不包含页面草稿或设备操作代际。
      </p>
      <label className="backup-consent">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
        />
        我了解明文风险，并选择保存备份到本机
      </label>
      <div className="button-row">
        <button
          className="primary"
          disabled={!consent || action.busy}
          onClick={() =>
            void action.run(async () => {
              const text = await backups.export();
              const url = URL.createObjectURL(
                new Blob([text], { type: 'application/json' }),
              );
              const link = document.createElement('a');
              link.href = url;
              link.download = 'jerklog-backup.json';
              link.click();
              // Allow the browser to consume the URL, then release its memory.
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }, '已交给浏览器保存，请确认下载完成。')
          }
        >
          生成本地备份
        </button>
        <button disabled={action.busy} onClick={onClose}>
          取消
        </button>
      </div>
      {action.feedback}
    </dialog>
  );
}
export function PrivacyData() {
  const [exporting, setExporting] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const action = useAction();
  const file = useRef<HTMLInputElement>(null);
  useEffect(
    () => () => {
      if (preview) backups.cancel(preview);
    },
    [preview],
  );
  const close = () => {
    if (preview) backups.cancel(preview);
    setPreview(undefined);
  };
  return (
    <section className="card privacy-data" aria-labelledby="privacy-data-title">
      <h2 id="privacy-data-title">数据备份与隐私管理</h2>
      <p>
        所有私人数据仅保存在当前浏览器 IndexedDB；本地存储和 JSON
        备份均未加密。清理浏览器、空间回收或设备损坏可能导致丢失，请按自己的需要备份。
      </p>
      <div className="backup-actions">
        <section>
          <h3>本地备份</h3>
          <p>一致性导出全部模块及历史快照，包含设置与内部操作状态。</p>
          <button onClick={() => setExporting(true)} disabled={action.busy}>
            导出 JSON 备份
          </button>
        </section>
        <section>
          <h3>整库替换恢复</h3>
          <p>
            仅支持本应用格式版本 1 / 数据库版本 5 的备份；上限 5 MiB、50,000
            条。先校验和预览，确认后覆盖全部数据；建议先导出当前数据。
          </p>
          <label>
            选择本地 JSON 备份
            <input
              ref={file}
              type="file"
              accept=".json,application/json"
              disabled={action.busy}
              onChange={(event) => {
                const selected = event.target.files?.[0];
                event.target.value = '';
                if (selected)
                  void action.run(async () => {
                    const backup = await readBackupFile(selected);
                    setPreview(await backups.previewRestore(backup));
                  }, '校验完成，请核对恢复预览。');
              }}
            />
          </label>
        </section>
        <section>
          <h3>清除全部用户数据</h3>
          <p>
            包括撤销状态、饮食忌口和设置。设置恢复默认；内置目录可重建。不会删除你已下载的备份文件，也不能保证磁盘取证级擦除。
          </p>
          <button
            className="danger"
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                setPreview(await backups.previewClear());
              }, '请核对清除范围并二次确认。')
            }
          >
            清除全部用户数据
          </button>
        </section>
      </div>
      {action.feedback}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {preview && <ConfirmDialog preview={preview} onClose={close} />}
    </section>
  );
}
