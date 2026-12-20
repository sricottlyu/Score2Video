import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Drum, Play, Square, Timer } from 'lucide-react';
import { startCalibration } from '@renderer/audio/calibration';
import { getAudioContext } from '@renderer/audio/externalAudioPlayer';
import { TRIM_LIMIT_MS, usePreviewSync } from '@renderer/audio/previewSync';
import { stopVoicePreview } from '@renderer/audio/previewVoice';
import { useProjectStore } from '@renderer/store/projectStore';
import '../styles/calibration.css';

function TrimControls() {
  const { trimMs, setTrimMs } = usePreviewSync();
  return (
    <div className="preview-sync">
      <button type="button" className="btn-secondary" disabled={trimMs <= -TRIM_LIMIT_MS}
        onClick={() => setTrimMs(trimMs - 10)}>−10</button>
      <input type="number" className="compact-select" aria-label="预览同步微调（毫秒）"
        key={trimMs} defaultValue={trimMs} min={-TRIM_LIMIT_MS} max={TRIM_LIMIT_MS} step={1}
        onBlur={e => {
          const input = e.currentTarget;
          if (Number.isFinite(input.valueAsNumber)) setTrimMs(input.valueAsNumber);
          input.value = String(usePreviewSync.getState().trimMs);
        }}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.currentTarget.value = String(trimMs);
          }
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
        }} />
      <span>毫秒</span>
      <button type="button" className="btn-secondary" disabled={trimMs >= TRIM_LIMIT_MS}
        onClick={() => setTrimMs(trimMs + 10)}>+10</button>
    </div>
  );
}

function ResetTrim() {
  return <button type="button" className="btn-chip preview-reset"
    onClick={() => usePreviewSync.getState().setTrimMs(0)}>归零</button>;
}

function CalibrationDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [bpm, setBpm] = useState(60);
  const [playing, setPlaying] = useState(true);
  const [beat, setBeat] = useState(-1);
  const [error, setError] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    setBeat(-1);
    if (!playing) return;
    let cancelled = false;
    let frame = 0;
    let session: ReturnType<typeof startCalibration> | undefined;
    async function start() {
      const ctx = getAudioContext();
      if (ctx.state === 'suspended') await ctx.resume();
      // 设备唤醒时用户可能已经关窗、停止或切换速度。
      if (cancelled) return;
      const current = startCalibration(ctx, bpm);
      session = current;
      let previous = -1;
      function tick() {
        const next = current.readBeat();
        if (next !== previous) setBeat(next);
        previous = next;
        frame = requestAnimationFrame(tick);
      }
      tick();
    }
    setError(false);
    void start().catch(() => {
      if (cancelled) return;
      setPlaying(false);
      setError(true);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      session?.stop();
    };
  }, [bpm, playing]);

  return createPortal(
    <dialog className="sync-calibration" ref={dialog} aria-labelledby="sync-heading"
      onCancel={event => { event.preventDefault(); close(); }}>
      <header>
        <h2 id="sync-heading"><Drum size={19} /> 独立节拍器</h2>
        <button className="btn-secondary calibration-toggle" onClick={() => setPlaying(!playing)}>
          {playing ? <><Square size={13} /> 停止</> : <><Play size={13} /> 开始</>}
        </button>
      </header>
      <div className="sync-lamps" aria-label="四拍循环，第一拍重音">
        {[1, 2, 3, 4].map(n => (
          <span key={n} aria-current={beat === n - 1 ? 'step' : undefined}>{n}</span>
        ))}
      </div>
      {error && <div role="alert">无法播放拍声，请检查输出设备后重新开始。</div>}
      <div className="calibration-tempo" role="group" aria-label="校准速度">
        {[60, 90, 120].map(value => (
          <button className="btn-chip" key={value} data-bpm={value} aria-pressed={bpm === value}
            onClick={() => setBpm(value)}>{value} BPM</button>
        ))}
      </div>
      <div className="panel-section-header">
        <strong>预览同步微调</strong>
        <ResetTrim />
      </div>
      <TrimControls />
      <p>对照橙色第一拍和重音。声音比灯晚就调大，早就调小。</p>
      <footer>
        <span>微调仅保存在本机，不改变工程和导出时间。</span>
        <button className="btn-primary" onClick={close}>完成</button>
      </footer>
    </dialog>, document.body
  );
}

export function PreviewSync() {
  const [open, setOpen] = useState(false);
  function calibrate() {
    const project = useProjectStore.getState();
    if (project.isPlaying) project.togglePlay();
    stopVoicePreview();
    setOpen(true);
  }

  return (
    <section className="panel-section">
      <div className="panel-section-header">
        <span className="section-title"><Timer size={15} /> 预览同步微调</span>
        <ResetTrim />
      </div>
      <TrimControls />
      <div className="panel-hint-text">
        声音比游标晚就调大，早就调小。仅影响本机预览，换设备时可归零。
      </div>
      <button className="btn-secondary open-calibration" onClick={calibrate}>
        <Drum size={15} /> 独立节拍器校准
      </button>
      {open && <CalibrationDialog close={() => setOpen(false)} />}
    </section>
  );
}
