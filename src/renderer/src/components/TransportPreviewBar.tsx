import { Pause, Play, RotateCcw } from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';

function formatTimeSec(sec: number): string {
  const sign = sec < 0 ? '-' : '';
  const abs = Math.abs(sec);
  const mins = Math.floor(abs / 60);
  const rem = abs - mins * 60;
  return `${sign}${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

/**
 * 底部播放走带控制条（第 1 阶段预览用，第 2 阶段将扩展为完整可缩放波形时间轴与速度曲线轨）
 */
export function TransportPreviewBar() {
  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const currentTimeSec = useProjectStore((s) => s.currentTimeSec);
  const renderStartSec = useProjectStore((s) => s.renderStartSec);
  const renderEndSec = useProjectStore((s) => s.renderEndSec);
  const tempoEngine = useProjectStore((s) => s.tempoEngine);

  const togglePlay = useProjectStore((s) => s.togglePlay);
  const stopAndReset = useProjectStore((s) => s.stopAndReset);
  const setCurrentTimeSec = useProjectStore((s) => s.setCurrentTimeSec);

  const currentBeat = tempoEngine.timeSecToBeat(Math.max(0, currentTimeSec));
  const currentBpm = tempoEngine.bpmAtBeat(Math.max(0, currentBeat));

  return (
    <footer className="transport-bar">
      <div className="transport-controls">
        <button
          type="button"
          className="btn-primary transport-play-btn"
          disabled={!scoreBundle}
          onClick={togglePlay}
        >
          {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          <span>{isPlaying ? '暂停' : '播放预览'}</span>
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={!scoreBundle}
          onClick={stopAndReset}
          title="回到起点"
        >
          <RotateCcw size={14} />
        </button>
      </div>

      <div className="transport-scrubber">
        <span className="time-readout">{formatTimeSec(currentTimeSec)}</span>
        <input
          type="range"
          min={renderStartSec}
          max={Math.max(renderStartSec + 0.1, renderEndSec)}
          step={0.01}
          disabled={!scoreBundle}
          value={currentTimeSec}
          onChange={(e) => setCurrentTimeSec(Number(e.target.value))}
        />
        <span className="time-readout">{formatTimeSec(renderEndSec)}</span>
      </div>

      <div className="transport-status">
        <span>当前速度: {currentBpm.toFixed(1)} BPM</span>
        <span className="phase-hint">阶段 1 预览引擎（60fps 三段式滚谱）</span>
      </div>
    </footer>
  );
}
