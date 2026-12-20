import { Drum, Timer, ListMusic, SlidersHorizontal } from 'lucide-react';
import { trackMix, type ClickMode, type TrackMix } from '@core/audio/mixSettings';
import { BankControls, VoicePicker } from '@renderer/banks/BankControls';
import { TRIM_LIMIT_MS, usePreviewSync } from '@renderer/audio/previewSync';
import { useProjectStore } from '@renderer/store/projectStore';
import { GainSlider } from './GainSlider';

function BeatControls({ countIn }: { countIn: boolean }) {
  const sound = useProjectStore(s => s.snapshot.sound);
  const enabled = useProjectStore(s => s.snapshot.countInEnabled);
  const bars = useProjectStore(s => s.snapshot.countInBars);
  const update = useProjectStore(s => s.updateSound);
  const setBars = useProjectStore(s => s.setCountInBars);
  const setEnabled = useProjectStore(s => s.setCountInEnabled);
  const label = countIn ? '开头预备拍' : '曲中节拍器';
  const mode = countIn ? sound.countMode : sound.songMode;
  const active = countIn ? enabled : mode !== 'off';
  const custom = sound.countPulses !== null;
  const audible = mode === 'both' || mode === 'audio';

  return (
    <div className="click-section">
      <div className="toggle-row">
        {countIn ? (
          <label className="checkbox-label">
            <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
            {label}
          </label>
        ) : <span>{label}</span>}
        <select aria-label={label + '模式'} className="compact-select" disabled={countIn && !enabled}
          value={mode} onChange={e => {
            const value = e.target.value as ClickMode;
            update(countIn ? { countMode: value } : { songMode: value });
          }}>
          {!countIn && <option value="off">关闭</option>}
          <option value="visual">仅画面</option>
          <option value="audio">仅声音</option>
          <option value="both">画面与声音</option>
        </select>
      </div>
      {countIn && enabled && (
        <div className="toggle-row">
          <label className="count-length">预备长度
            <select className="compact-select" aria-label="预备长度" value={custom ? sound.countPulses! : bars}
              onChange={e => custom ? update({ countPulses: Number(e.target.value) }) : setBars(Number(e.target.value))}>
              {Array.from({ length: custom ? 128 : 16 }, (_, i) => <option key={i}>{i+1}</option>)}
            </select>
          </label>
          <select className="compact-select" aria-label="预备单位" value={custom ? 'pulse' : 'bar'}
            onChange={e => {
              const first = useProjectStore.getState().snapshot.measures[0];
              update({ countPulses: e.target.value === 'bar' ? null : Math.min(128, bars * first.numerator) });
            }}>
            <option value="bar">整小节</option>
            <option value="pulse">拍（按分母）</option>
          </select>
        </div>
      )}
      {active && audible && <GainSlider label={label + '音量'} value={countIn ? sound.countGainDb : sound.songGainDb}
        change={(gain, commit) => update(countIn ? { countGainDb: gain } : { songGainDb: gain }, commit)} />}
    </div>
  );
}

function PreviewSync() {
  const { trimMs, setTrimMs } = usePreviewSync();
  return (
    <section className="panel-section">
      <div className="panel-section-header">
        <span className="section-title"><Timer size={15} /> 预览同步微调</span>
        <button type="button" className="btn-chip preview-reset" onClick={() => setTrimMs(0)}>归零</button>
      </div>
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
            if (e.key === 'Escape') e.currentTarget.value = String(trimMs);
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
          }} />
        <span>毫秒</span>
        <button type="button" className="btn-secondary" disabled={trimMs >= TRIM_LIMIT_MS}
          onClick={() => setTrimMs(trimMs + 10)}>+10</button>
      </div>
      <div className="panel-hint-text">
        自动同步后，声音比游标晚就调大，早就调小。仅影响本机预览，换设备时可归零。
      </div>
    </section>
  );
}

function MixerTrack({ name, index }: { name: string; index: number }) {
  const track = useProjectStore(s => trackMix(s.snapshot.sound, index));
  const update = useProjectStore(s => s.updateSound);

  function edit(patch: Partial<TrackMix>, commit = true) {
    const { sound } = useProjectStore.getState().snapshot;
    update({ tracks: { ...sound.tracks, [index]: { ...trackMix(sound, index), ...patch } } }, commit);
  }

  return (
    <div className="mixer-channel" data-track={index}>
      <div className="mixer-title">
        <small>{String(index + 1).padStart(2, '0')}</small>
        <strong title={name}>{name}</strong>
        <button type="button" aria-label={name + ' 静音'} title="静音" aria-pressed={track.mute}
          className="mix-mute" onClick={() => edit({ mute: !track.mute })}>M</button>
        <button type="button" aria-label={name + ' 独奏'} title="独奏，可同时选择多轨" aria-pressed={track.solo}
          className="mix-solo" onClick={() => edit({ solo: !track.solo })}>S</button>
      </div>
      <VoicePicker index={index} />
      <GainSlider label="轨道音量" value={track.gainDb} change={(gainDb, commit) => edit({ gainDb }, commit)} />
    </div>
  );
}

export function SoundPanel() {
  const score = useProjectStore(s => s.scoreBundle);
  const enabled = useProjectStore(s => s.snapshot.sound.enabled);
  const gain = useProjectStore(s => s.snapshot.sound.gainDb);
  const grouped = useProjectStore(s => s.snapshot.sound.grouped);
  const update = useProjectStore(s => s.updateSound);

  return (
    <>
      <section className="panel-section">
        <div className="panel-section-header">
          <span className="section-title"><ListMusic size={15} /> 乐器音源</span>
          {score && <label className="checkbox-label">
            <input type="checkbox" checked={enabled} onChange={e => update({ enabled: e.target.checked })} />
            启用合成
          </label>}
        </div>
        <BankControls />
        {score && <GainSlider label="合成总音量" value={gain} change={(gainDb, commit) => update({ gainDb }, commit)} />}
      </section>
      <PreviewSync />
      {score && <>
        <section className="panel-section">
          <span className="section-title"><Drum size={15} /> 节拍器</span>
          <BeatControls countIn />
          <BeatControls countIn={false} />
          <label className="checkbox-label" title="例如 6/8 每小节提示两次，12/8 提示四次，预备长度保持不变">
            <input type="checkbox" checked={grouped} onChange={e => update({ grouped: e.target.checked })} />
            复合拍按大拍提示（每三拍一组）
          </label>
        </section>
        <section className="panel-section">
          <span className="section-title"><SlidersHorizontal size={15} /> 分轨混音</span>
          <div className="panel-hint-text">M 静音 · S 独奏，仅影响合成乐器。隐藏谱表不会静音。</div>
          {score.tracks.map(t => <MixerTrack name={t.name} key={t.index} index={t.index} />)}
        </section>
      </>}
    </>
  );
}
