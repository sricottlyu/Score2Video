import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, X } from 'lucide-react';
import type { Match } from '@core/alignment/guide';
import { formatTimeMs } from '@core/timeline/timecode';
import { useProjectStore, type ProjectStoreState } from '@renderer/store/projectStore';
import { useAlignment, type Editor } from './useAlignment';
import { AlignmentWave } from './AlignmentWave';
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
        setBase(useProjectStore.getState());
      }}><AudioLines size={15}/> 自动对轨</button>
    {base && base.snapshot === snapshot && createPortal(
      <AlignmentDialog state={base} close={() => setBase(undefined)} />, document.body)}
  </>;
}

function label(m: Match) {
  return m.missing ? '未匹配' : m.repeatFrom !== undefined ? '疑似重复' : m.gap ? '多出录音' :
    m.quality < .55 ? '需核对' : '候选';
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
    <span>演奏顺序　M</span>
    <input type="number" aria-label="调整起始小节" value={first || ''} onChange={e => setFirst(Number(e.target.value))}/>
    <span>至 M</span>
    <input type="number" aria-label="调整结束小节" value={last || ''} onChange={e => setLast(Number(e.target.value))}/>
    <button className="btn-secondary btn-xs" disabled={!valid} onClick={() => arrange(first - 1, last, 'repeat')}>再演一遍</button>
    <button className="btn-secondary btn-xs" disabled={!valid || last - first + 1 === range.to - range.from}
      onClick={() => arrange(first - 1, last, 'skip')}>跳过这段</button>
  </div>;
}

function SelectedMatch({ state, editor }: { state: ProjectStoreState; editor: Editor }) {
  const { range, selected, results, waits, setWaits, anchors, pin } = editor;
  const m = results!.rows[selected - range.from];
  const [sec, setSec] = useState(m.start.toFixed(3));
  const [gap, setGap] = useState(m.gap.toFixed(3));
  const locked = (selected === range.from && selected > 0) ||
    (range.protect && editor.snapshot.keyframes.some(k => Math.abs(k.beat - editor.snapshot.measures[selected].startBeat) < 1e-8));
  return <>
    <AlignmentWave editor={editor} state={state} cursor={Number(sec)} pick={t => setSec(t.toFixed(3))} />
    <div className="alignment-row">
      <label>M{selected + 1} 起点（录音秒）
        <input type="number" className="wide" min="0" step=".001" value={sec} onChange={e => setSec(e.target.value)} />
      </label>
      <button className="btn-secondary btn-xs" disabled={locked || !sec || !Number.isFinite(Number(sec))}
        onClick={() => pin(Number(sec))}>{locked ? '已保护' : '锁定并重算'}</button>
      {anchors[selected] !== undefined && <button className="btn-secondary btn-xs" onClick={() => pin(null)}>解除锚点</button>}
      <small>点击波形可取时间</small>
    </div>
    {!!m.gap && <div className="alignment-row extra">
      <label>前面多出约 {m.gap.toFixed(3)} 秒
        <input className="wide" type="number" step=".001" value={gap} onChange={e => setGap(e.target.value)}/>
      </label>
      <button className="btn-secondary btn-xs" disabled={!(Number(gap) > 0)}
        onClick={() => setWaits({ ...waits, [selected]: Number(gap) })}>用作停留</button>
      <button className="btn-secondary btn-xs" onClick={() => setWaits({ ...waits, [selected]: 0 })}>按变速处理</button>
      {waits[selected] !== undefined && <strong>{waits[selected] ? '停留 ' + waits[selected] + ' 秒' : '变速'}</strong>}
    </div>}
    {m.missing && <small>未找到可靠的对应录音。可重新指定起点、缩小分析范围或在下方跳过。</small>}
    {m.repeatFrom !== undefined && <small>可能多演了 M{m.repeatFrom + range.from + 1}–{selected}，请试听后确认范围。</small>}
  </>;
}

function AlignmentDialog({ state, close }: { state: ProjectStoreState; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useAlignment(state);
  const { snapshot, range, resize, results, selected, select, progress, preview, error } = editor;
  const n = snapshot.measures.length;
  const [onlyIssues, filter] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const changed = snapshot.playOrder !== state.snapshot.playOrder;
  const status = preview?.next;
  const audio = status?.externalAudio;
  const intro = audio ? -Math.max(audio.offsetSec, audio.clipStartSec) : 0;
  const outro = audio && preview?.tempo
    ? Math.min(audio.offsetSec + audio.durationSec, audio.clipEndSec) - preview.tempo.getScoreEndTimeSec() : 0;
  const issues = results?.rows.filter(m => label(m) !== '候选').length ?? 0;
  const disabled = progress !== null;
  const row = results?.rows[selected - range.from];

  return <dialog className="align-dialog" ref={dialog} aria-label="自动对轨"
    onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
    <header className="alignment-row">
      <AudioLines size={19}/><h2>自动对轨</h2><small>本机分析 · 确认前不修改工程</small>
      <button className="icon-btn-sm" aria-label="关闭" onClick={close}><X size={15}/></button>
    </header>
    <fieldset disabled={disabled} className="alignment-row">
      <label>展开小节 M <input type="number" min="1" max={n} value={range.from + 1 || ''}
        onChange={e => resize({ ...range, from: Number(e.target.value) - 1 })}/></label>
      <label>至 M <input type="number" min="1" max={n} value={range.to || ''}
        onChange={e => resize({ ...range, to: Number(e.target.value) })}/></label>
      <button className="btn-secondary btn-xs" onClick={() => resize({ ...range, from: 0, to: n })}>全曲</button>
      <label><input type="checkbox" checked={range.protect}
        onChange={e => resize({ ...range, protect: e.target.checked })}/> 保留已有关键帧时刻与录音偏移</label>
      <button className="btn-primary" onClick={() => void editor.analyze()}>{results ? '重新分析' : '开始分析'}</button>
    </fieldset>
    <small>只拟合所选区间内的速度曲线。局部分析固定与前后段相接的时刻。起点从第一小节开始且未勾选保护时，可移动录音。</small>
    {changed && <p className="issue">顺序已临时调整，时间保护以新顺序为准。请核对接缝处的连音、音色和拍号。</p>}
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
    {!disabled && results && row && <div className="alignment-review">
      <div>
        <label><input type="checkbox" checked={onlyIssues} onChange={e => filter(e.target.checked)}/> 只看需核对的 {issues} 处</label>
        <div className="alignment-list">{results.rows.map((m, i) => {
          const index = i + range.from;
          if (onlyIssues && label(m) === '候选' && index !== selected) return null;
          const { originalBarNumber: original, startBeat, durationBeats } = snapshot.measures[index];
          const tempo = preview?.tempo;
          const seconds = tempo && tempo.movingTimeAtBeat(startBeat + durationBeats) - tempo.movingTimeAtBeat(startBeat);
          return <button key={i} aria-pressed={selected === index} onClick={() => select(index)}>
            <b>M{index + 1} <small>原 {original}</small></b>
            <span>{m.missing ? '—' : formatTimeMs(m.start)}
              {!!seconds && <small style={{ display: 'block' }}>平均 {(60 * durationBeats / seconds).toFixed(1)} BPM</small>}
            </span>
            <small className={label(m) !== '候选' ? 'issue' : ''}>{results.pins[index] !== undefined ? '锚点' : label(m)}</small>
          </button>;
        })}</div>
      </div>
      <div><SelectedMatch state={state} editor={editor} key={selected}/></div>
    </div>}
    {!disabled && <>
      <Arrangement key={selected + '/' + !!results + '/' + n} editor={editor}/>
      <small>顺序修改仅作用于本工程，包含所选小节内的关键帧与停留。修改后请重新分析。{changed && ' 当前草稿共 ' + n + ' 小节。'}</small>
    </>}
    {(error || preview?.problem || failed) && <p className="issue" role="alert">{error || preview?.problem || '工程已变化，请重新打开对轨。'}</p>}
    <footer className="alignment-row">
      {status && <strong>拟合后共 {status.keyframes.length} 个关键帧　录音偏移 {status.externalAudio!.offsetSec.toFixed(3)} 秒</strong>}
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
