import { useId } from 'react';
import { ChevronDown, Drum } from 'lucide-react';
import { useStore } from 'zustand';
import { MIN_AUDIO_GAIN_DB, MAX_AUDIO_GAIN_DB, GAIN_SLIDER_STEP_DB } from '@core/audio/gain';
import type { ReviewMetronomeState } from './auditionMetronome';

export function ReviewMetronome({ metronome }: { metronome: ReviewMetronomeState }) {
  const { settings } = metronome;
  const { enabled, db, light } = useStore(settings);
  const panel = useId();
  const gain = (value: number) => settings.setState({ db: value });
  return <div className="review-metronome">
    <button type="button" role="switch" aria-checked={enabled} aria-label="试听节拍器"
      title="所有试听共用节拍器，录音未定位处不打拍。只影响本次对轨。"
      onClick={() => settings.setState({ enabled: !enabled, light: null })}>
      <Drum size={15}/>节拍器<i aria-hidden="true" data-beat={light}/>
    </button>
    <button type="button" popoverTarget={panel} aria-label="节拍器音量" title="调整试听节拍器音量">
      <ChevronDown size={14}/>
    </button>
    <div className="click-volume" popover="auto" id={panel}>
      <div>拍声音量<strong>{db > 0 ? '+' : ''}{db.toFixed(1)} dB</strong></div>
      <div><input type="range" aria-label="试听节拍器音量" min={MIN_AUDIO_GAIN_DB} max={MAX_AUDIO_GAIN_DB}
        value={db} step={GAIN_SLIDER_STEP_DB} onChange={e => gain(e.currentTarget.valueAsNumber)} onDoubleClick={() => gain(0)}/>
        <button type="button" className="btn-link-sm" onClick={() => gain(0)}>归零</button></div>
      <p>所有试听共用，仅本次对轨有效。<br/>录音未定位处不打拍。</p>
    </div>
  </div>;
}
