import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { FolderOpen, Library, RefreshCw, Square, Volume2, X } from 'lucide-react';
import { trackMix, type BankInfo, type BankRef, type Binding, type Preset } from '@core/audio/mixSettings';
import { previewVoice, stopVoicePreview } from '@renderer/audio/previewVoice';
import { useProjectStore } from '@renderer/store/projectStore';
import { describeError, useBankActions } from './actions';
import { bankRef, describeVoice, withBinding } from './bindings';
import { bankCatalog, refreshBanks } from './catalog';
import { fileLabel, includesText, presetCode, sizeLabel } from './presentation';

interface DialogProps {
  initial: BankRef;
  index?: number;
  close: () => void;
}

export function BankDialog({ initial, index, close }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { banks, directory, loading, warnings } = useStore(bankCatalog);
  const { busy, notice, add, promote, locate, reveal, changeDirectory } = useBankActions();
  const [selected, setSelected] = useState(initial.id);
  const [filter, setFilter] = useState('');
  const sound = useProjectStore(state => state.snapshot.sound);
  const score = useProjectStore(state => state.scoreBundle);
  const track = score?.tracks.find(item => item.index === index);
  const update = useProjectStore(state => state.updateSound);
  const visible = banks.filter(item => includesText(filter, item.name, fileLabel(item), item.author, item.path, item.id));
  const bank = visible.find(item => item.id === selected) ?? visible[0];
  const missing = banks.filter(item => item.source === 'temporary' && item.error).map(item => item.id);
  const locked = busy || loading;
  const binding = track && trackMix(sound, track.index).binding;
  const bound = binding?.mode === 'manual' ? binding.font : sound.font;
  const active = bank && binding && bound.id === bank.id ? describeVoice(binding, track, bank).preset : undefined;
  const inUse = bank && (sound.font.id === bank.id || Object.values(sound.tracks).some(
    mix => mix.binding.mode === 'manual' && mix.binding.font.id === bank.id
  ));

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    void refreshBanks();
    return () => element.close();
  }, []);

  function show(ref: BankRef) {
    setSelected(ref.id);
    setFilter('');
  }

  function bind(next: Binding) {
    if (!track) return;
    update(withBinding(sound, track.index, next));
    close();
  }

  return createPortal(
    <dialog className="bank-dialog" ref={dialog} aria-labelledby="bank-heading"
      onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close(); }}>
      <header className="bank-bar">
        <h2 id="bank-heading"><Library size={17} />{track ? `为「${track.name}」选择音色` : '音源库'}</h2>
        {track && <>
          <button className="btn-secondary" onClick={() => bind({ mode: 'auto' })}
            title={track.reason ?? '使用工程默认音源，跟随原谱换音色'}>恢复自动</button>
          <button className="btn-secondary" onClick={() => bind({ mode: 'none' })}>解除绑定</button>
        </>}
        <button className="icon-btn" aria-label="关闭" onClick={close}><X size={16} /></button>
      </header>
      <section className="bank-tools">
        <div className="bank-bar">
          <button className="btn-primary" disabled={busy} onClick={() => void add('library', show)}>批量添加到库</button>
          <button className="btn-secondary" disabled={!score || busy} onClick={() => void add('temporary', show)}>临时添加</button>
          <button className="btn-secondary" disabled={locked} onClick={() => void refreshBanks()}>
            <RefreshCw size={13} />{loading ? '检查中…' : '刷新'}
          </button>
          {!!missing.length && <button className="btn-secondary" disabled={locked}
            onClick={() => void locate(missing, true, show)}>按目录查找缺失音源 ({missing.length})</button>}
          <span className="bank-note bank-total">
            {banks.length} 个音源 · {sizeLabel(banks.reduce((sum, item) => sum + item.size, 0))}
          </span>
        </div>
        <div className="bank-bar">
          <button className="btn-secondary" disabled={busy} onClick={() => void reveal()}>
            <FolderOpen size={14} />打开库目录
          </button>
          <span className="bank-note bank-directory" title={directory}>{directory}</span>
          <button className="btn-secondary" title="更换长期库目录，原有文件留在原处" disabled={busy}
            onClick={() => void changeDirectory(false)}>更换目录</button>
          <button className="btn-secondary" disabled={busy} onClick={() => void changeDirectory(true)}>恢复默认目录</button>
        </div>
      </section>
      {(notice || warnings.length > 0) && <div className="bank-status" role="status">
        {notice || warnings[0]}
      </div>}
      <div className="bank-body">
        <section className="bank-sidebar">
          <input className="compact-select" type="search" aria-label="搜索音源" placeholder="搜索音源、路径、作者"
            value={filter} onChange={event => setFilter(event.target.value)} />
          <div className="bank-list">
            {visible.map(item => (
              <button key={item.id} className="bank-item" aria-pressed={item.id === bank?.id}
                title={item.path} onClick={() => setSelected(item.id)}>
                <strong>{item.name}</strong>
                <span>{fileLabel(item)}</span>
                <span className={item.error ? 'bank-warning' : ''}>
                  {item.error ? '不可用' : `${item.presets.length} 个音色 · ${sizeLabel(item.size)}`}
                  {item.id === sound.font.id && ' · 工程默认'}
                  {item.source !== 'builtin' && !item.error && ' · ' + item.id.slice(0, 8)}
                </span>
              </button>
            ))}
            {!visible.length && <p className="bank-note">{loading ? '正在检查音源…' : '未找到符合条件的音源'}</p>}
          </div>
        </section>
        {bank && (
          <section className="bank-detail">
            <div className="bank-info">
              <strong>{bank.name}</strong>
              <span className="bank-note">
                {bank.error ? '不可用' : '可用'} · {bank.path?.split('.').pop()?.toUpperCase() || '未知格式'}
                {bank.version && ' · 格式版本 ' + bank.version} · 作者 {bank.author || '未注明'}
              </span>
              <span className="bank-note bank-path" title={bank.path}>{bank.path || '无路径记录'}</span>
              {bank.error && <div className="bank-warning" role="alert">{bank.error}</div>}
            </div>
            <div className="bank-bar bank-options">
              {bank.source !== 'builtin' && (!bank.error || bank.source === 'library') &&
                <button className="btn-secondary" disabled={busy} onClick={() => void reveal(bank.id)}>定位文件</button>}
              {bank.error && <button className="btn-secondary" disabled={locked} onClick={() => void refreshBanks()}>重试</button>}
              {bank.error && bank.source === 'temporary' && <button className="btn-primary"
                disabled={locked} onClick={() => void locate([bank.id], false, show)}>重新定位原文件</button>}
              {!bank.error && bank.source === 'temporary' && <button className="btn-secondary"
                disabled={locked} onClick={() => void promote(bank.id)}>复制入库</button>}
              {bank.source === 'temporary' && sound.temporary.some(item => item.id === bank.id) &&
                <button className="btn-secondary" disabled={busy || inUse} title={inUse ? '请先改选正在使用的音源' : '只移除本工程引用，保留原文件'}
                  onClick={() => update({ temporary: sound.temporary.filter(item => item.id !== bank.id) })}>移出工程</button>}
              {!track && !bank.error && <button className="btn-secondary" disabled={!score || busy || sound.font.id === bank.id}
                onClick={() => update({ font: bankRef(bank) })}>
                {sound.font.id === bank.id ? '已设为工程默认' : '设为工程默认'}
              </button>}
            </div>
            {!bank.error && <PresetList key={bank.id} bank={bank} active={active}
              choose={track ? preset => bind({ mode: 'manual', font: bankRef(bank), preset }) : undefined} />}
          </section>
        )}
      </div>
      <footer className="bank-note">
        {track ? '指定音色将覆盖整条轨道。恢复自动后，只按原谱明确指定的乐器演奏。'
          : '临时添加只记录原文件位置。复制入库会保留原件，更换库目录不会移动文件。'}
      </footer>
    </dialog>, document.body
  );
}

interface PresetProps {
  bank: BankInfo;
  active?: Preset;
  choose?: (preset: Preset) => void;
}

function PresetList({ bank, active, choose }: PresetProps) {
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(128);
  const generation = useRef(0);
  const presets = bank.presets.filter(p => includesText(query, p.name, presetCode(p), p.bank === 128 ? '鼓组' : undefined));

  function stop() {
    generation.current++;
    stopVoicePreview();
  }
  useEffect(() => stop, []);

  async function play(preset: Preset) {
    setError('');
    const version = ++generation.current;
    try {
      await previewVoice(bankRef(bank), preset);
    } catch (reason) {
      if (version === generation.current) setError(describeError(reason));
    }
  }

  return (
    <>
      <div className="bank-bar bank-search">
        <input className="compact-select" type="search" placeholder="搜索音色、编号或鼓组" aria-label="搜索音色"
          value={query} onChange={event => { setQuery(event.target.value); setLimit(128); }} />
        <span className="bank-note">{presets.length} 项</span>
        <button className="btn-secondary" onClick={stop}><Square size={12} />停止试听</button>
      </div>
      {error && <div className="bank-warning" role="alert">{error}</div>}
      <div className="bank-presets">
        {presets.slice(0, limit).map((preset, index) => (
          <div className={'bank-bar bank-preset' + (active === preset ? ' bank-active' : '')} key={index}>
            <span className="bank-code" title="音色库编号 / 音色编号">{presetCode(preset)}</span>
            <span className="bank-preset-name">{preset.name}{preset.bank === 128 && ' · 鼓组'}</span>
            <button className="btn-secondary" aria-label={'试听 ' + preset.name} onClick={() => void play(preset)}>
              <Volume2 size={14} />试听
            </button>
            {choose && <button className="btn-primary" aria-label={'指定 ' + preset.name} onClick={() => choose(preset)}>指定</button>}
          </div>
        ))}
        {!presets.length && <p className="bank-note">此音源没有符合条件的音色</p>}
        {presets.length > limit && <button className="btn-secondary" onClick={() => setLimit(limit + 128)}>加载更多音色</button>}
      </div>
    </>
  );
}
