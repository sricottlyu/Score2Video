import { AlertCircle, ArrowRight, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { projectTiming } from '@core/project/projectTiming';
import { rangeBounds } from '@core/video/exportRange';
import { createScene, type VideoSheet } from '@core/video/frame';
import { formatTimeMs } from '@core/timeline/timecode';
import { bankCatalog } from '@renderer/banks/catalog';
import { useProjectStore } from '@renderer/store/projectStore';
import { AudioSettings, OutputKind, VideoSettings } from './ExportSettings';
import { ExportPreview } from './ExportPreview';
import { RangeFields } from './RangeFields';
import { fileSize, message, reviewExport } from './prepare';

export function ExportDialog({ sheet, close }: { sheet: VideoSheet | null; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [failure, setFailure] = useState('');
  const snapshot = useProjectStore(s => s.snapshot);
  const engine = useProjectStore(s => s.tempoEngine);
  const score = useProjectStore(s => s.scoreBundle);
  const recording = useProjectStore(s => s.audioAsset);
  const catalog = useStore(bankCatalog);
  const timing = useMemo(() => projectTiming(snapshot, engine), [snapshot, engine]);
  const scene = useMemo(() => sheet && createScene(sheet, snapshot, timing), [sheet, snapshot, timing]);
  const { start, end } = rangeBounds(snapshot.output.range, timing) ?? {
    start: timing.renderStartSec, end: timing.renderEndSec
  };
  const review = useMemo(() => score && reviewExport(snapshot, score, timing, sheet,
    !!recording, catalog.banks, catalog.loading), [snapshot, score, timing, sheet, recording, catalog]);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => { setFailure(''); }, [snapshot]);
  const { profile, mix, error } = review ?? {};
  const wav = snapshot.output.kind === 'wav';
  const warning = mix?.warnings.join(' ');
  const sound = profile?.audioCodec;
  const audioLabel = sound === 'pcm_s24le' ? 'PCM 24 位' : sound === 'aac' ? 'AAC' : sound === 'libopus' ? 'Opus' : '无声';

  async function submit() {
    if (choosing || !profile || !mix) return;
    const state = useProjectStore.getState();
    const api = window.score2videoApi?.mediaExport;
    if (!api) return setFailure('需要在桌面版中导出。');
    if (state.snapshot !== snapshot) return;
    setChoosing(true);
    setFailure('');
    try {
      const ok = await api.start({
        name: state.savedProject?.fileName || state.fileName || '未命名',
        snapshot, sheet: wav ? null : sheet, mix: sound ? mix : null,
        recordingChannels: mix.recording ? recording!.audioBuffer.numberOfChannels : 0
      });
      if (ok) close();
    } catch (error) {
      setFailure(message(error));
    } finally {
      setChoosing(false);
    }
  }

  return <dialog ref={dialog} className="export-dialog" aria-label="导出" onCancel={event => {
    event.preventDefault();
    if (!choosing) close();
  }} onKeyDown={event => {
    if (event.defaultPrevented || choosing || !event.ctrlKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    const state = useProjectStore.getState();
    if (key === 'y' || event.shiftKey) state.redo();
    else state.undo();
  }}>
    <div className="export-shell">
      <header className="export-heading">
        <h2>导出</h2>
        <OutputKind />
        <button className="icon-btn" aria-label="关闭导出" disabled={choosing} onClick={close}><X size={16} /></button>
      </header>
      <div className="export-content">
        <div className="export-left">
          <ExportPreview scene={scene} timing={timing} start={start} end={end} mix={mix} busy={choosing} />
          <RangeFields timing={timing} />
        </div>
        <div className="export-options">
          {!wav && <VideoSettings />}
          <AudioSettings />
        </div>
      </div>
      <footer className="export-footer">
        <div className="export-summary">
          {profile && <div>
            <strong>{profile.format.toUpperCase()}</strong>
            {!wav && <span>{profile.width} × {profile.height} · {profile.fps} fps</span>}
            <span>{audioLabel}{sound ? ' · 48 kHz' : ''}</span>
            <span>{formatTimeMs(profile.duration)}</span>
            <span>约 {fileSize(profile.estimatedBytes)}</span>
          </div>}
          {failure || error || warning ?
            <p role="alert" className={failure || error ? 'export-error' : 'export-warning'}>
              <AlertCircle size={14} />{failure || error || warning}
            </p>
            : <p>当前设置随工程保存。导出启动后，继续编辑不会改变本次文件。</p>}
        </div>
        <button className="btn-primary export-submit" onClick={() => void submit()} disabled={choosing || !mix || !profile}>
          {choosing ? '正在选择位置…' : '选择位置并导出'}<ArrowRight size={16} />
        </button>
      </footer>
    </div>
  </dialog>;
}
