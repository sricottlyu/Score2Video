import {
  Anchor,
  Drum,
  Piano,
  Magnet,
  Maximize2,
  MousePointer,
  PauseCircle,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { countInQuarters } from '@core/audio/mixSettings';
import { MAX_PX_PER_SEC, MIN_PX_PER_SEC } from '@core/timeline/magneticSnap';
import { formatTimeMs } from '@core/timeline/timecode';
import { useProjectStore } from '@renderer/store/projectStore';

interface TimelineToolbarProps {
  onHold: (time: number) => void;
  onZoomStep: (factor: number) => void;
  onZoomSet: (nextPxPerSec: number) => void;
  onFitTimeline: () => void;
}

// 逐帧变化的秒数只在读数区订阅，按钮仅在可用状态变化时更新。
function PlaybackReadout() {
  const currentTimeSec = useProjectStore(s => s.currentTimeSec);
  const renderEndSec = useProjectStore(s => s.renderEndSec);
  const tempoEngine = useProjectStore(s => s.tempoEngine);
  const snapshot = useProjectStore(s => s.snapshot);
  const countInBars = snapshot.countInEnabled ? snapshot.countInBars : 0;
  const position = tempoEngine.positionAtTime(currentTimeSec, countInBars, countInQuarters(snapshot));
  const currentMeasure = position?.measure;
  const beatInBar = (position?.pulseIndex ?? 0) + 1;
  const hold = tempoEngine.holds.atTime(currentTimeSec);
  const tempoText = hold ? '停留 ' + (hold.end - currentTimeSec).toFixed(2) + 's'
    : (snapshot.initialBpm === null ? '--' : tempoEngine.bpmAtTimeSec(currentTimeSec).toFixed(1)) + ' BPM';

  return <>
    <div className="timeline-timecode" title="当前时间位置 / 工程总终点（精确至 1ms）">
      <strong>{formatTimeMs(currentTimeSec)}</strong>
      <span>/ {formatTimeMs(renderEndSec)}</span>
    </div>

    {currentMeasure && (
      <div className="timeline-meter-pill">
        {position?.inCountIn ? (
          <span>预备拍 · {currentMeasure.numerator}/{currentMeasure.denominator}</span>
        ) : (
          <span>
            M{currentMeasure.originalBarNumber} · 拍 {beatInBar}/{currentMeasure.numerator} ({currentMeasure.numerator}/
            {currentMeasure.denominator})
          </span>
        )}
        <span className="pill-divider">|</span>
        <strong>{tempoText}</strong>
      </div>
    )}
  </>;
}

function insertAtPlayhead() {
  const { tempoEngine, currentTimeSec, snapshot, snapEnabled, insertKeyframe } = useProjectStore.getState();
  if (tempoEngine.holds.atTime(currentTimeSec)) return;
  // 标尺显示到毫秒，舍入后的时间优先还原关键帧与小节线，避免产生极短的新区间。
  const near = (beat: number) => Math.abs(tempoEngine.beatToTimeSec(beat) - currentTimeSec) <= .0005;
  const nearby = snapshot.keyframes.find(k => near(k.beat));
  const bar = snapEnabled ? snapshot.measures.find(m => near(m.startBeat)) : undefined;
  insertKeyframe(nearby?.beat ?? bar?.startBeat ?? tempoEngine.timeSecToBeat(currentTimeSec));
}

export function TimelineToolbar({ onHold, onZoomStep, onZoomSet, onFitTimeline }: TimelineToolbarProps) {
  const hasScore = useProjectStore(s => !!s.scoreBundle);
  const canPlayback = useProjectStore(s => !!s.scoreBundle && s.snapshot.initialBpm !== null);
  const synth = useProjectStore(s => s.snapshot.sound.enabled);
  const clickMode = useProjectStore(s => s.snapshot.sound.songMode);
  const clicks = clickMode === 'audio' || clickMode === 'both';
  const isPlaying = useProjectStore(s => s.isPlaying);
  const isAuditioning = useProjectStore(s => s.isPlaying && s.auditionEndSec !== null);
  const inHold = useProjectStore(s => !!s.tempoEngine.holds.atTime(s.currentTimeSec));
  const canEditHold = useProjectStore(s => !s.isPlaying && s.currentTimeSec >= 0 && s.currentTimeSec <= s.scoreEndTimeSec);
  const activeTool = useProjectStore(s => s.activeTool);
  const snapEnabled = useProjectStore(s => s.snapEnabled);
  const timelinePxPerSec = useProjectStore(s => s.timelinePxPerSec);
  const { updateSound, togglePlay, stopAndReset, setActiveTool, toggleSnapEnabled } = useProjectStore.getState();

  // 对数映射滑块 [0, 100] <-> [MIN_PX_PER_SEC, MAX_PX_PER_SEC]
  const zoomRatio =
    Math.log(timelinePxPerSec / MIN_PX_PER_SEC) / Math.log(MAX_PX_PER_SEC / MIN_PX_PER_SEC);
  const zoomSliderValue = Math.round(Math.min(100, Math.max(0, zoomRatio * 100)));

  return (
    <div className="timeline-toolbar">
      <div className="timeline-toolbar-group">
        <button
          type="button"
          className={`btn-primary timeline-play-btn ${isAuditioning ? 'is-audition' : ''}`}
          disabled={!canPlayback}
          onClick={togglePlay}
          title={canPlayback ? '播放或暂停预览 (空格)' : '请先填写初始 BPM 后播放'}
        >
          {isPlaying ? <Pause size={14} /> : <Play size={14} />}
          <span>{isAuditioning ? '停止试听' : isPlaying ? '暂停' : '播放预览'}</span>
        </button>

        <button
          type="button"
          className="btn-secondary"
          disabled={!canPlayback}
          onClick={stopAndReset}
          title="回到工程起点"
        >
          <RotateCcw size={13} />
        </button>

        <button className={`btn-tool-toggle ${synth ? 'is-on' : ''}`} title="内置乐器合成"
          aria-pressed={synth} disabled={!hasScore} onClick={() => updateSound({ enabled: !synth })}>
          <Piano size={15} />
        </button>
        <button className={`btn-tool-toggle ${clicks ? 'is-on' : ''}`} title="曲中节拍声（保留拍灯设置）"
          aria-pressed={clicks} disabled={!hasScore}
          onClick={() => updateSound({ songMode: ({ off: 'audio', audio: 'off', both: 'visual', visual: 'both' } as const)[clickMode] })}>
          <Drum size={15} />
        </button>

        <PlaybackReadout />
      </div>

      <div className="timeline-toolbar-group">
        <div className="tool-segmented">
          <button
            type="button"
            className={activeTool === 'pointer' ? 'is-active' : ''}
            disabled={!hasScore}
            onClick={() => setActiveTool('pointer')}
            title="常规指针工具 (V)：拖动播放头、编辑速度节点与平移外部音频"
          >
            <MousePointer size={13} />
            <span>[V] 指针</span>
          </button>
          <button
            type="button"
            className={activeTool === 'barline' ? 'is-active-barline' : ''}
            disabled={!canPlayback}
            onClick={() => setActiveTool('barline')}
            title="小节线对轨工具 (W)：拖拽小节线或右键输入 毫秒级时间对齐实录波形"
          >
            <Anchor size={13} />
            <span>[W] 对轨</span>
          </button>
        </div>

        <button
          type="button"
          className={`btn-tool-toggle ${snapEnabled ? 'is-on' : ''}`}
          disabled={!hasScore}
          onClick={toggleSnapEnabled}
          title="拍点/小节线磁力吸附开关 (S)；拖拽时按住 Alt 可临时自由微调"
        >
          <Magnet size={13} />
          <span>磁吸</span>
        </button>

        <button
          type="button"
          className="btn-secondary"
          disabled={!canPlayback || inHold}
          onClick={insertAtPlayhead}
          title="在当前播放头所在拍插入或编辑 BPM / 拍号关键帧"
        >
          <Plus size={13} />
          <span>关键帧</span>
        </button>
      </div>

      <div className="timeline-toolbar-group timeline-zoom-group">
        <button type="button" className={inHold ? 'btn-tool-toggle is-on' : 'btn-tool-toggle'}
          disabled={!canPlayback || !canEditHold}
          title="暂停后在游标处添加或编辑停留，双击速度轴的停留色块可修改" onClick={() => onHold(useProjectStore.getState().currentTimeSec)}>
          <PauseCircle size={14}/> 停留
        </button>
        <button
          type="button"
          className="icon-btn-sm"
          disabled={!hasScore}
          onClick={() => onZoomStep(0.75)}
          title="横向缩小"
        >
          <ZoomOut size={13} />
        </button>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          disabled={!hasScore}
          value={zoomSliderValue}
          onChange={(e) => {
            const pct = Number(e.target.value) / 100;
            const nextPx = MIN_PX_PER_SEC * Math.pow(MAX_PX_PER_SEC / MIN_PX_PER_SEC, pct);
            onZoomSet(nextPx);
          }}
          title="时间轴横向缩放（也可使用 Ctrl + 滚轮 以指针为中心缩放）"
        />
        <button
          type="button"
          className="icon-btn-sm"
          disabled={!hasScore}
          onClick={() => onZoomStep(1.35)}
          title="横向放大"
        >
          <ZoomIn size={13} />
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={!hasScore}
          onClick={onFitTimeline}
          title="适应整首曲目视图"
        >
          <Maximize2 size={12} />
          <span>全曲</span>
        </button>
      </div>
    </div>
  );
}
