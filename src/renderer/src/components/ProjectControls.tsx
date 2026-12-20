import { useEffect, useRef, useState } from 'react';
import { FilePlus2, FolderOpen, History, Save, SaveAll, X } from 'lucide-react';
import { RECOVERY_INTERVALS, type RecoveryCopy } from '@shared/ipcTypes';
import { useProjectStore } from '@renderer/store/projectStore';
import '../styles/projectControls.css';

const get = useProjectStore.getState;
const set = useProjectStore.setState;

function RecoverySettings() {
  const { recent, interval, recoveries } = useProjectStore(s => s.projectList);
  return (
    <>
      <div className="project-options">
        <select className="compact-select" value="" aria-label="最近工程" disabled={!recent.length}
          onChange={event => void get().openProjectFromDisk(event.target.value)}>
          <option value="" disabled>最近工程</option>
          {recent.map(file => <option key={file} value={file}>{file}</option>)}
        </select>
        <button type="button" className="btn-secondary" onClick={() => {
          set({ recoveryVisible: true });
          void get().refreshProjects();
        }}>
          <History size={13} /> 恢复{recoveries.length > 0 ? ' (' + recoveries.length + ')' : ''}
        </button>
      </div>
      <label className="project-options" title="只写恢复副本，不会覆盖正式工程。每个工程最多保留五份。">
        自动恢复间隔
        <select className="compact-select" value={interval}
          onChange={event => void get().setRecoveryInterval(Number(event.target.value))}>
          {RECOVERY_INTERVALS.map(value => (
            <option key={value} value={value}>
              {value === 0 ? '关闭' : value === 30 ? '30 秒' : (value / 60) + ' 分钟'}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function ProjectControls() {
  const loaded = useProjectStore(s => !!s.scoreBundle);
  const missing = useProjectStore(s => s.audioAsset ? null : s.snapshot.externalAudio);
  const decoding = useProjectStore(s => s.isDecodingAudio);
  const warning = useProjectStore(s => s.projectWarning);
  return (
    <>
      <div className="project-actions">
        <button type="button" className="btn-secondary" title="新建工程 (Ctrl+N)" onClick={() => void get().newProject()}>
          <FilePlus2 size={13} /> 新建
        </button>
        <button type="button" className="btn-secondary" title="打开工程 (Ctrl+O)"
          onClick={() => void get().openProjectFromDisk()}>
          <FolderOpen size={13} /> 打开
        </button>
        <button type="button" className="btn-secondary" title="保存工程 (Ctrl+S)" disabled={!loaded}
          onClick={() => void get().saveProjectToDisk()}>
          <Save size={13} /> 保存
        </button>
        <button type="button" className="btn-secondary" title="另存为 (Ctrl+Shift+S)" disabled={!loaded}
          onClick={() => void get().saveProjectToDisk(true)}>
          <SaveAll size={13} /> 另存为
        </button>
      </div>
      <RecoverySettings />
      {warning && (
        <div className="alert-banner alert-warn" role="status">
          <span>{warning}</span>
          <button className="alert-close-btn" aria-label="关闭提示" onClick={() => set({ projectWarning: null })}>
            <X size={12} />
          </button>
        </div>
      )}
      {missing && (
        <div className="recording-missing">
          <span title={missing.filePath ?? undefined}>录音未连接 · {missing.fileName}</span>
          <div className="btn-row">
            <button className="btn-secondary" disabled={decoding} onClick={() => void get().reconnectRecording()}>
              重新关联录音
            </button>
            {missing.fingerprint && (
              <button className="btn-secondary" disabled={decoding} onClick={() => void get().reconnectRecording(true)}>
                按目录查找
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function RecoveryEntry({ copies, close }: { copies: RecoveryCopy[]; close: () => void }) {
  const [version, select] = useState(copies[0].id);
  const [busy, setBusy] = useState(false);
  const copy = copies.find(c => c.id === version) ?? copies[0];
  const original = copy.target;
  async function open(originalFile?: string) {
    setBusy(true);
    const ok = originalFile ? await get().openProjectFromDisk(originalFile) : await get().recoverProject(copy);
    if (ok) close();
    setBusy(false);
  }
  return (
    <section className="recovery-entry">
      <strong>{copy.title}</strong>
      <span className="file-sub">{original
        ? original.filePath + ' · 手动保存于 ' + new Date(original.modifiedAt).toLocaleString()
        : '从未手动保存'}</span>
      <label className="project-options">
        恢复副本
        <select className="compact-select" value={copy.id} onChange={event => select(event.target.value)}>
          {copies.map((item, i) => (
            <option key={item.id} value={item.id}>
              {new Date(item.createdAt).toLocaleString()}{i === 0 && ' · 最新'}
            </option>
          ))}
        </select>
      </label>
      <div className="btn-row">
        <button className="btn-primary" disabled={busy} onClick={() => void open()}>恢复选中版本</button>
        {original && <button className="btn-secondary" disabled={busy}
          onClick={() => void open(original.filePath)}>打开原件</button>}
        <button className="btn-link-sm is-danger" disabled={busy} onClick={() => {
          if (window.confirm('放弃“' + copy.title + '”的全部恢复副本？原件会保留。')) {
            void get().discardRecovery(copy.projectId);
          }
        }}>放弃全部副本</button>
      </div>
    </section>
  );
}

export function ProjectRecovery() {
  const dialog = useRef<HTMLDialogElement>(null);
  const visible = useProjectStore(s => s.recoveryVisible);
  const copies = useProjectStore(s => s.projectList.recoveries);
  const error = useProjectStore(s => s.loadError);
  const close = () => set({ recoveryVisible: false });
  useEffect(() => {
    if (!visible) return;
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [visible]);
  if (!visible) return null;
  const groups = new Map<string, RecoveryCopy[]>();
  for (const copy of copies) {
    const list = groups.get(copy.projectId) ?? [];
    list.push(copy);
    groups.set(copy.projectId, list);
  }
  return (
    <dialog className="project-recovery" aria-labelledby="recovery-title" ref={dialog} onCancel={close}>
      <div className="panel-section-header">
        <h2 id="recovery-title">恢复上次中断的工程</h2>
        <button className="btn-secondary" onClick={close}>稍后处理</button>
      </div>
      <p>{copies.length ? '恢复后会打开带星号的工程，原件会保留到你主动保存。' : '没有待处理的恢复副本。'}</p>
      {error && <div className="alert-banner alert-error" role="alert">{error}</div>}
      {Array.from(groups, ([id, items]) => <RecoveryEntry key={id} copies={items} close={close} />)}
    </dialog>
  );
}
