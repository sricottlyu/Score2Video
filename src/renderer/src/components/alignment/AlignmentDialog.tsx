import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Maximize2, Minimize2, X } from 'lucide-react';
import { stopVoicePreview } from '@renderer/audio/previewVoice';
import { useProjectStore, type ProjectStoreState } from '@renderer/store/projectStore';
import { useAlignment, type Editor } from './useAlignment';
import { AlignmentReview } from './AlignmentReview';
import './alignment.css';

export function AutoAlignButton() {
  const [base, setBase] = useState<ProjectStoreState>();
  const ready = useProjectStore(s => !!s.audioAsset && !!s.snapshot.initialBpm && !s.isDecodingAudio);
  const snapshot = useProjectStore(s => s.snapshot);
  useEffect(() => {
    if (base && base.snapshot !== snapshot) setBase(undefined);
  }, [base, snapshot]);
  return <>
    <button className="btn-secondary" disabled={!ready} title="按曲谱和录音分析小节线，确认前不改工程"
      onClick={() => {
        const s = useProjectStore.getState();
        if (s.isPlaying) s.togglePlay();
        stopVoicePreview();
        setBase(useProjectStore.getState());
      }}><AudioLines size={15}/> 自动对轨</button>
    {base && base.snapshot === snapshot && createPortal(
      <AlignmentDialog state={base} close={() => setBase(undefined)} />, document.body)}
  </>;
}

function Arrangement({ editor }: { editor: Editor }) {
  const { results, range, selected, arrange } = editor;
  const item = results?.rows[selected - range.from];
  let end = selected;
  while (results?.rows[end + 1 - range.from]?.missing && item?.missing) end++;
  const [first, setFirst] = useState((item?.repeatFrom !== undefined ? range.from + item.repeatFrom : selected) + 1);
  const [last, setLast] = useState(item?.repeatFrom !== undefined ? selected : end + 1);
  const valid = Number.isInteger(range.from) && range.from >= 0 && Number.isInteger(range.to) &&
    range.to <= editor.snapshot.measures.length && Number.isInteger(first) && Number.isInteger(last) && first > range.from && last <= range.to && first <= last;
  return <div className="alignment-row">
    <span>第</span>
    <input type="number" aria-label="调整起始小节" value={first || ''} onChange={e => setFirst(Number(e.target.value))}/>
    <span>至</span>
    <input type="number" aria-label="调整结束小节" value={last || ''} onChange={e => setLast(Number(e.target.value))}/>
    <span>小节</span>
    <button className="btn-secondary btn-xs" disabled={!valid} onClick={() => arrange(first - 1, last, 'repeat')}>再演一遍</button>
    <button className="btn-secondary btn-xs" disabled={!valid || last - first + 1 === range.to - range.from}
      onClick={() => arrange(first - 1, last, 'skip')}>跳过这段</button>
  </div>;
}

function AlignmentDialog({ state, close }: { state: ProjectStoreState; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useAlignment(state);
  const { snapshot, range, resize, results, selected, progress, preview, error } = editor;
  const n = snapshot.measures.length;
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      node.close();
      window.score2videoApi?.reportAlignment?.('idle');
    };
  }, []);
  const changed = snapshot.playOrder !== state.snapshot.playOrder;
  const status = preview?.next;
  const audio = status?.externalAudio;
  const intro = audio ? -Math.max(audio.offsetSec, audio.clipStartSec) : 0;
  const outro = audio && preview?.tempo
    ? Math.min(audio.offsetSec + audio.durationSec, audio.clipEndSec) - preview.tempo.getScoreEndTimeSec() : 0;
  const disabled = progress !== null;
  const row = results?.rows[selected - range.from];
  useEffect(() => {
    if (disabled || !row) window.score2videoApi?.reportAlignment?.(disabled ? 'analysis' : 'alignment');
  }, [disabled, row]);

  return <dialog className="align-dialog" data-expanded={expanded && !disabled && !!row} ref={dialog} aria-label="自动对轨"
    onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
    <header className="alignment-row">
      <AudioLines size={19}/><h2>自动对轨</h2><small>按演奏顺序编号，反复已展开。悬停小节号可查看原谱位置。</small>
      {!disabled && row && <button className="btn-secondary btn-xs" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? <><Minimize2 size={14}/>恢复布局</> : <><Maximize2 size={14}/>放大核对</>}
      </button>}
      <button className="icon-btn-sm" aria-label="关闭" onClick={close}><X size={15}/></button>
    </header>
    <fieldset disabled={disabled} className="alignment-row">
      <label>分析第 <input type="number" min="1" max={n} value={range.from + 1 || ''}
        onChange={e => resize({ ...range, from: Number(e.target.value) - 1 })}/></label>
      <label>至 <input type="number" min="1" max={n} value={range.to || ''}
        onChange={e => resize({ ...range, to: Number(e.target.value) })}/> 小节</label>
      <button className="btn-secondary btn-xs" onClick={() => resize({ ...range, from: 0, to: n })}>全曲</button>
      <label><input type="checkbox" checked={range.protect}
        onChange={e => resize({ ...range, protect: e.target.checked })}/> 保留已有关键帧时刻与录音偏移</label>
      <button className="btn-primary" onClick={() => void editor.analyze()}>{results ? '重新分析' : '开始分析'}</button>
    </fieldset>
    {!results && <p className="align-help">先分析，再选小节对照曲谱和录音。确认应用前不会修改工程。局部分析固定与前后段相接的时刻，取消保护且从第一小节开始时可移动录音。</p>}
    {editor.lastFill ? <small>补齐和插线只改草稿。重新分析会覆盖推算结果，保留已跳过的小节。</small> :
      changed && <p className="issue">顺序已临时调整，时间保护以新顺序为准。请核对接缝处的连音、音色和拍号。</p>}
    {audio && !disabled && (intro > .0005 || outro > .25) && <div className="alignment-row">
      {intro > .0005 && <label className={audio.keepPreZeroAudio ? '' : 'issue'}>
        <input type="checkbox" aria-label="保留谱前录音" checked={audio.keepPreZeroAudio}
          onChange={e => editor.keepIntro(e.target.checked)}/> 保留 0 秒前的 {intro.toFixed(3)} 秒录音
        {audio.keepPreZeroAudio ? '（可能与预备拍重叠）' : '（当前略过）'}
      </label>}
      {outro > .25 && <small>谱尾另有 {outro.toFixed(3)} 秒录音，画面停在曲末。请核对尾奏或重复。</small>}
    </div>}
    {disabled && <div className="alignment-row">
      <progress value={progress} max={1}/><span>{Math.floor(progress * 100)}%</span>
      <button className="btn-secondary" onClick={editor.cancel}>停止分析</button>
    </div>}
    {!disabled && results && row && <AlignmentReview editor={editor} state={state}/>}
    {!disabled && <details className="arrange-options">
      <summary>调整演奏顺序（确认有重复或漏奏时使用）</summary>
      <Arrangement key={selected + '/' + !!results + '/' + n} editor={editor}/>
      <small>只调整本工程的演奏顺序，所选小节的关键帧和停留一起变化。修改后请重新分析。{changed && ' 当前草稿共 ' + n + ' 小节。'}</small>
    </details>}
    {(error || preview?.problem || failed) && <p className="issue" role="alert">{error || preview?.problem || '工程已变化，请重新打开对轨。'}</p>}
    <footer className="alignment-row">
      {status && <strong>应用后共 {status.keyframes.length} 个关键帧　录音偏移 {status.externalAudio!.offsetSec.toFixed(3)} 秒</strong>}
      <button className="btn-secondary btn-xs" disabled={disabled} onClick={editor.reset}>重置草稿</button>
      <button className="btn-secondary" onClick={close}>取消</button>
      <button className="btn-primary" disabled={!status || disabled || !!error}
        onClick={() => {
          if (status && state.applyAlignment(state.snapshot, status, editor.score)) close();
          else setFailed(true);
        }}>确认应用</button>
    </footer>
  </dialog>;
}
