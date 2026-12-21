import { AudioLines, Trash2 } from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';
import { AutoAlignButton } from './alignment/AlignmentDialog';
import { GainSlider } from './GainSlider';

export function RecordingPanel() {
  const externalAudio = useProjectStore(s => s.snapshot.externalAudio);
  const isDecodingAudio = useProjectStore((s) => s.isDecodingAudio);
  const pickMedia = useProjectStore(s => s.pickMedia);
  const setExternalAudioEnabled = useProjectStore((s) => s.setExternalAudioEnabled);
  const removeExternalAudio = useProjectStore((s) => s.removeExternalAudio);
  const setExternalAudioOffsetSec = useProjectStore((s) => s.setExternalAudioOffsetSec);
  const setExternalAudioGainDb = useProjectStore((s) => s.setExternalAudioGainDb);
  const setKeepPreZeroAudio = useProjectStore((s) => s.setKeepPreZeroAudio);
  const setExternalAudioTrim = useProjectStore((s) => s.setExternalAudioTrim);

  return (
    <section className="panel-section">
      <div className="panel-section-header">
        <span className="section-title">
          <AudioLines size={15} /> 外部音频对轨
        </span>
      </div>

      {!externalAudio ? (
        <>
          <button
            type="button"
            className="btn-secondary"
            disabled={isDecodingAudio}
            onClick={() => void pickMedia('audio')}
          >
            {isDecodingAudio ? '正在解析音频波形...' : '导入外部音频 (WAV / MP3 / FLAC...)'}
          </button>
          <div className="panel-hint-text">
            将录音拖入时间轴即可对轨。首次导入会关闭内置演奏，可在「声音」中重新开启。
          </div>
        </>
      ) : (
        <>
          <div className="file-meta-card">
            <div className="audio-card-head">
              <div className="file-name">{externalAudio.fileName}</div>
              <div className="audio-card-actions">
                <button
                  type="button"
                  className="btn-link-sm"
                  disabled={isDecodingAudio}
                  onClick={() => void pickMedia('audio')}
                >
                  替换
                </button>
                <button
                  type="button"
                  className="btn-link-sm is-danger"
                  onClick={removeExternalAudio}
                  title="移除外部音频"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
            <div className="file-sub">
              时长 {externalAudio.durationSec.toFixed(3)}s · {externalAudio.sampleRate} Hz
            </div>
          </div>

          <AutoAlignButton />
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={externalAudio.enabled}
              onChange={(e) => setExternalAudioEnabled(e.target.checked)}
            />
            <span>启用外部音频轨道</span>
          </label>

          {externalAudio.enabled && (
            <>
              <div className="field-grid-2">
                <label className="field-label">
                  <span>起始偏移 (秒)</span>
                  <input
                    type="number"
                    step={0.001}
                    value={Number(externalAudio.offsetSec.toFixed(3))}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setExternalAudioOffsetSec(v, true);
                    }}
                  />
                </label>
                <label className="field-label">
                  <span>结束裁剪线 (秒)</span>
                  <input
                    type="number"
                    step={0.001}
                    value={Number(externalAudio.clipEndSec.toFixed(3))}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        setExternalAudioTrim(externalAudio.clipStartSec, v, true);
                      }
                    }}
                  />
                </label>
              </div>

              <GainSlider label="音频音量增益" value={externalAudio.gainDb} change={setExternalAudioGainDb} />

              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={externalAudio.keepPreZeroAudio}
                  onChange={(e) => setKeepPreZeroAudio(e.target.checked)}
                />
                <span>保留 0 秒前音频</span>
              </label>

              {externalAudio.keepPreZeroAudio ? (
                <label className="field-label">
                  <span>起始裁剪线 (秒)</span>
                  <input
                    type="number"
                    step={0.001}
                    value={Number(externalAudio.clipStartSec.toFixed(3))}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        setExternalAudioTrim(v, externalAudio.clipEndSec, true);
                      }
                    }}
                  />
                </label>
              ) : (
                <div className="panel-hint-text">
                  当前自动丢弃 0.000s 之前的冗余音频，绝不混入开头预备拍。
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
