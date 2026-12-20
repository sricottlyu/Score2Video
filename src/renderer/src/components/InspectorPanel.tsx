import { useEffect, useState } from 'react';
import { FileMusic, Palette, RotateCcw, RotateCw, Volume2, X } from 'lucide-react';
import { trackMix } from '@core/audio/mixSettings';
import { startBankCatalog } from '@renderer/banks/catalog';
import { useProjectStore } from '@renderer/store/projectStore';
import { AppearancePanel } from './AppearancePanel';
import { ProjectPanel } from './ProjectPanel';
import { SoundPanel } from './SoundPanel';
import '../styles/inspector.css';

const tabs = [
  { name: '工程', icon: FileMusic, Panel: ProjectPanel },
  { name: '画面', icon: Palette, Panel: AppearancePanel },
  { name: '声音', icon: Volume2, Panel: SoundPanel }
];

export function InspectorPanel() {
  const [selected, select] = useState(0);
  const { Panel } = tabs[selected];
  const canUndo = useProjectStore(s => s.canUndo);
  const canRedo = useProjectStore(s => s.canRedo);
  const undo = useProjectStore(s => s.undo);
  const redo = useProjectStore(s => s.redo);
  const notice = useProjectStore(s => s.statusNotice);
  const error = useProjectStore(s => s.loadError);
  const clear = useProjectStore(s => s.clearNotice);
  const projectId = useProjectStore(s => s.projectId);
  const score = useProjectStore(s => s.scoreBundle);
  const sound = useProjectStore(s => s.snapshot.sound);
  const unassigned = score?.tracks.filter(t =>
    t.program === null && trackMix(sound, t.index).binding.mode === 'auto'
  ).length ?? 0;

  // 播放也需要音源目录，无需用户先打开「声音」。
  useEffect(startBankCatalog, []);
  useEffect(() => select(0), [projectId]);

  return (
    <aside className="inspector-panel">
      <div className="inspector-header">
        <nav aria-label="工程设置">
          {tabs.map(({ name, icon: Icon }, index) => (
            <button type="button" key={name} aria-pressed={selected === index} onClick={() => select(index)}>
              <Icon size={14} />{name}
            </button>
          ))}
        </nav>
        <div className="history-actions">
          <button className="icon-btn" title="撤回 (Ctrl+Z)" disabled={!canUndo} onClick={undo}><RotateCcw size={14} /></button>
          <button className="icon-btn" title="重做 (Ctrl+Y)" disabled={!canRedo} onClick={redo}><RotateCw size={14} /></button>
        </div>
      </div>
      {notice && <div role="status" className="alert-banner alert-info">
        <span>{notice}</span>
        <button className="alert-close-btn" aria-label="关闭通知" onClick={clear}><X size={12} /></button>
      </div>}
      {error && <div role="alert" className="alert-banner alert-error">{error}</div>}
      {selected === 0 && sound.enabled && unassigned > 0 && (
        <button type="button" className="alert-banner alert-warn" onClick={() => select(2)}>
          {unassigned} 条轨道未指定音色，暂不发声。前往「声音」手动选择
        </button>
      )}
      <div key={selected} className="inspector-content"><Panel /></div>
    </aside>
  );
}
