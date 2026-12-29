import { useState } from 'react';
import { useStore } from 'zustand';
import { ChevronRight, Library, Plus } from 'lucide-react';
import { trackMix, type BankRef } from '@core/audio/mixSettings';
import { useProjectStore } from '@renderer/store/projectStore';
import { useBankActions } from './actions';
import { bankRef, describeVoice, projectBanks } from './bindings';
import { bankCatalog } from './catalog';
import { BankDialog } from './BankDialog';
import { bankLabel, presetCode } from './presentation';
import './banks.css';

export function BankControls() {
  const { banks, loading, warnings } = useStore(bankCatalog);
  const sound = useProjectStore(state => state.snapshot.sound);
  const loaded = useProjectStore(state => !!state.scoreBundle);
  const update = useProjectStore(state => state.updateSound);
  const [editing, setEditing] = useState<BankRef | null>(null);
  const actions = useBankActions();
  const selected = banks.find(bank => bank.id === sound.font.id);
  const missing = projectBanks(sound).refs.filter(ref => !banks.some(bank => bank.id === ref.id && !bank.error));
  if (sound.font.id === 'builtin' && selected?.error) missing.unshift(sound.font);

  return (
    <div className="bank-controls">
      <label className="field-label">
        工程默认音源
        <select className="compact-select" value={sound.font.id} disabled={!loaded}
          title={selected?.path} onChange={event => {
            const next = banks.find(bank => bank.id === event.target.value);
            if (next && !next.error) update({ font: bankRef(next) });
          }}>
          {(!selected || selected.error) && (
            <option value={sound.font.id} disabled>{sound.font.name} · {loading ? '检查中' : '不可用'}</option>
          )}
          {banks.filter(bank => !bank.error).map(bank => (
            <option key={bank.id} value={bank.id}>{bankLabel(bank)}</option>
          ))}
        </select>
      </label>
      <div className="btn-row">
        <button className="btn-secondary" onClick={() => setEditing(sound.font)}>
          <Library size={14} />管理音源库
        </button>
        <button className="btn-secondary" disabled={!loaded || actions.busy}
          title="只在当前工程引用，保留原文件" onClick={() => void actions.add('temporary')}>
          <Plus size={14} />临时添加
        </button>
      </div>
      {!!missing.length && !loading && (
        <button className="alert-banner alert-warn" onClick={() => setEditing(missing[0])}>
          {missing.length} 个工程音源不可用 · 检查与重连
        </button>
      )}
      {!!warnings.length && <div className="alert-banner alert-warn">{warnings[0]}</div>}
      {actions.notice && <div className="bank-note" role="status">{actions.notice}</div>}
      {editing && <BankDialog initial={editing} close={() => setEditing(null)} />}
    </div>
  );
}

export function VoicePicker({ index }: { index: number }) {
  const [open, setOpen] = useState(false);
  const track = useProjectStore(state => state.scoreBundle?.tracks.find(item => item.index === index));
  const binding = useProjectStore(state => trackMix(state.snapshot.sound, index).binding);
  const fallback = useProjectStore(state => state.snapshot.sound.font);
  const font = binding.mode === 'manual' ? binding.font : fallback;
  const bank = useStore(bankCatalog, state => state.banks.find(item => item.id === font.id));
  const { preset, reason } = describeVoice(binding, track, bank);
  const mode = binding.mode === 'manual' ? '手动' : '自动';
  const label = preset ? `${mode} · ${preset.name}` :
    binding.mode === 'manual' ? `${binding.preset.name} · 不可用` : '未绑定 · 选音色';
  return (
    <div className="bank-picker">
      <button className="btn-secondary" onClick={() => setOpen(true)}
        title={preset && bank ? `${bankLabel(bank)} · ${presetCode(preset)}` : reason}>
        <span>{label}</span><ChevronRight size={14} />
      </button>
      {reason && <div className="bank-note">{reason}</div>}
      {open && <BankDialog initial={font} index={index} close={() => setOpen(false)} />}
    </div>
  );
}
