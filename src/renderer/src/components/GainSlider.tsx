import { MIN_AUDIO_GAIN_DB, MAX_AUDIO_GAIN_DB, GAIN_SLIDER_STEP_DB } from '@core/audio/gain';
import { EditInput } from './EditInput';

interface GainProps {
  label: string;
  value: number;
  change: (db: number, commit: boolean) => void;
}

export function GainSlider({ label, value, change }: GainProps) {
  return (
    <div className="slider-field">
      <div className="slider-header">
        <span>{label}</span>
        <span className="gain-readout-row">
          {value !== 0 && <button type="button" className="btn-link-sm" onClick={() => change(0, true)}>归零</button>}
          <strong>{value > 0 ? '+' : ''}{value.toFixed(1)} dB</strong>
        </span>
      </div>
      <EditInput type="range" aria-label={label} min={MIN_AUDIO_GAIN_DB} max={MAX_AUDIO_GAIN_DB}
        step={GAIN_SLIDER_STEP_DB} value={value} onValue={(v, commit) => change(Number(v), commit)}
        onDoubleClick={() => change(0, true)} title="双击恢复 0 dB" />
    </div>
  );
}
