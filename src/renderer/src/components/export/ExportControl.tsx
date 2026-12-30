import { Check, Download, FolderOpen, Square, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ExportStatus } from '@shared/export';
import type { VideoSheet } from '@core/video/frame';
import { stopVoicePreview } from '@renderer/audio/previewVoice';
import { useProjectStore } from '@renderer/store/projectStore';
import { ExportDialog } from './ExportDialog';
import { message } from './prepare';
import './export.css';

const stages = { preparing: '准备素材', mixing: '混合音频', rendering: '绘制视频', finishing: '封装文件' };
const active = (job: ExportStatus | null) => job?.state === 'running' || job?.state === 'canceling';
function duration(seconds: number) {
  const value = Math.max(1, Math.ceil(seconds));
  return value < 60 ? value + ' 秒' : Math.floor(value / 60) + ' 分 ' + value % 60 + ' 秒';
}

function JobStatus({ job, dismiss }: { job: ExportStatus; dismiss: () => void }) {
  const [problem, setProblem] = useState('');
  async function action(kind: 'open' | 'reveal' | 'cancel') {
    try {
      const api = window.score2videoApi!.mediaExport;
      if (kind === 'cancel') await api.cancel(job.id);
      else await api.result(job.id, kind);
    } catch (error) {
      setProblem(message(error));
    }
  }
  const error = problem || job.message;
  return <div className="export-job" role="status" title={job.path} data-state={job.state}>
    {active(job) ? <>
      <span>{job.state === 'canceling' ? '正在取消' : stages[job.stage]}</span>
      <progress max={1} value={job.fraction} />
      <strong>{Math.floor(job.fraction * 100)}%</strong>
      <span>{job.remaining === null ? '已用 ' + duration(job.elapsed) : '约剩 ' + duration(job.remaining)}</span>
      <button className="btn-secondary" disabled={job.state === 'canceling'} onClick={() => void action('cancel')}>
        <Square size={11} />取消导出
      </button>
    </> : <>
      {job.state === 'completed' && <><Check size={15} />已导出
        <button className="btn-secondary" onClick={() => void action('open')}>打开文件</button>
        <button className="btn-secondary" onClick={() => void action('reveal')}><FolderOpen size={14} />所在目录</button>
      </>}
      {job.state === 'canceled' && '已取消导出'}
      {error && <span className="export-error" title={error}>{error}</span>}
      <button className="icon-btn" aria-label="收起导出结果" onClick={dismiss}><X size={14} /></button>
    </>}
  </div>;
}

export function ExportControl({ sheet }: { sheet: VideoSheet | null }) {
  const [visible, setVisible] = useState(false);
  const [job, setJob] = useState<ExportStatus | null>(null);
  const loaded = useProjectStore(s => !!s.scoreBundle);
  const loading = useProjectStore(s => s.isDecodingAudio);
  const disabled = !loaded || loading || active(job);
  const open = useCallback(() => {
    if (disabled || document.querySelector('dialog[open]')) return;
    const state = useProjectStore.getState();
    state.cancelInteractiveEdit();
    if (state.isPlaying) state.togglePlay();
    stopVoicePreview();
    setVisible(true);
  }, [disabled]);

  useEffect(() => window.score2videoApi?.mediaExport?.onStatus(setJob), []);
  useEffect(() => {
    function hotkey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'e') return;
      event.preventDefault();
      if (!event.repeat) open();
    }
    window.addEventListener('keydown', hotkey);
    return () => window.removeEventListener('keydown', hotkey);
  }, [open]);

  return <>
    {job && <JobStatus key={job.id} job={job} dismiss={() => setJob(null)} />}
    <button className="btn-primary export-open" title="导出视频或 WAV · Ctrl+E" disabled={disabled} onClick={open}>
      <Download size={15} />导出
    </button>
    {visible && loaded && <ExportDialog sheet={sheet} close={() => setVisible(false)} />}
  </>;
}
