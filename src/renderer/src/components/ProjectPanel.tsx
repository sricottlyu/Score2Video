import { FileMusic, Sliders, Sparkles } from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';
import { ProjectControls } from './ProjectControls';
import { RecordingPanel } from './RecordingPanel';
import { ImportScoreButton } from './ImportScoreButton';
import { SpeedInput } from './SpeedInput';

export function ProjectPanel() {
  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const fileName = useProjectStore((s) => s.fileName);
  const loadDemoScore = useProjectStore((s) => s.loadDemoScore);
  return (
    <>
      <section className="panel-section">
        <span className="section-title"><FileMusic size={15} /> 曲谱工程</span>
        <div className="btn-row">
          <ImportScoreButton className="flex-1" />
          <button type="button" className="btn-secondary" onClick={loadDemoScore} title="加载内置摇滚演示">
            <Sparkles size={14} /> 示例
          </button>
        </div>
        <ProjectControls />
        {fileName && (
          <div className="file-meta-card">
            <div className="file-name">{fileName}</div>
            <div className="file-sub">
              {scoreBundle?.title}
              {scoreBundle ? ` · 展开后 ${scoreBundle.measures.length} 小节` : ''}
            </div>
          </div>
        )}
      </section>
      {scoreBundle && <RecordingPanel />}
      {scoreBundle && <OpeningSettings />}
    </>
  );
}

function OpeningSettings() {
  const initialBpmDetected = useProjectStore((s) => s.initialBpmDetected);
  const setInitialBpm = useProjectStore((s) => s.setInitialBpm);
  const setOpeningTimeSignature = useProjectStore((s) => s.setOpeningTimeSignature);
  const bpm = useProjectStore(s => s.snapshot.initialBpm);
  const numerator = useProjectStore(s => s.snapshot.openingNumerator);
  const denominator = useProjectStore(s => s.snapshot.openingDenominator);

  return (
    <section className="panel-section">
      <div className="panel-section-header">
        <span className="section-title">
          <Sliders size={15} /> 初始速度与拍号
        </span>
      </div>

      {!initialBpmDetected && bpm === null && (
        <div className="alert-banner alert-warn">
          未能从曲谱识别到初始速度，请手动填写 BPM 以保证滚谱速率准确。
        </div>
      )}

      <div className="field-grid-2">
        <label className="field-label">
          <span>初始 BPM</span>
          <SpeedInput bpm={bpm} commit={value => setInitialBpm(value)} />
        </label>

        <div className="field-label">
          <span>开头拍号</span>
          <div className="time-sig-row">
            <input
              type="number"
              min={1}
              max={32}
              value={numerator}
              onChange={(e) =>
                setOpeningTimeSignature(Number(e.target.value), denominator)
              }
            />
            <span>/</span>
            <select
              value={denominator}
              onChange={(e) =>
                setOpeningTimeSignature(numerator, Number(e.target.value))
              }
            >
              {[1, 2, 4, 8, 16].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </section>
  );
}
