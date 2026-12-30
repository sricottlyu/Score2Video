import { withOpacity, type THEME_PRESETS } from '@core/video/appearance';
import { CanvasPosition, CanvasSize, IndicatorControls, Slider, VideoModeButtons } from './CanvasControls';
import { Focus, Layers, Palette, Ratio } from 'lucide-react';
import type { StaffDisplayMode } from '@core/score/scoreLoader';
import { useProjectStore } from '@renderer/store/projectStore';
import { EditInput } from './EditInput';

export function AppearancePanel() {
  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const visual = useProjectStore(s => s.snapshot.visual);
  const visible = useProjectStore(s => s.snapshot.visibleTrackIndices);
  const staff = useProjectStore(s => s.snapshot.trackStaffModes);
  const toggleTrackVisibility = useProjectStore((s) => s.toggleTrackVisibility);
  const setTrackStaffMode = useProjectStore((s) => s.setTrackStaffMode);
  const updateVisual = useProjectStore((s) => s.updateVisual);
  const applyThemePreset = useProjectStore((s) => s.applyThemePreset);

  const strip = visual.videoMode === 'overlayStrip';
  const highlightOpacity = parseInt(visual.highlightColor.slice(7), 16) / 255;
  const swatch = (key: keyof typeof THEME_PRESETS.lightPaper, label: string) => (
    <label className="color-item">
      <span>{label}</span>
      <EditInput name={key} type="color" value={visual[key].slice(0, 7)}
        onValue={(color, commit) => updateVisual({
          themePreset: 'custom', [key]: key === 'highlightColor' ? withOpacity(color, highlightOpacity) : color
        }, commit)} />
    </label>
  );

  return (
    <>
      {/* 乐器轨道与谱表开关 */}
      {scoreBundle && (
        <section className="panel-section">
          <div className="panel-section-header">
            <span className="section-title">
              <Layers size={15} /> 渲染轨道与谱表 ({visible.length}/{scoreBundle.tracks.length})
            </span>
          </div>
          <div className="track-list">
            {scoreBundle.tracks.map((track) => {
              const checked = visible.includes(track.index);
              const staffMode = staff[track.index] ?? track.defaultStaffMode;
              return (
                <div key={track.index} className="track-item">
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTrackVisibility(track.index)}
                    />
                    <span className="track-name">{track.name}</span>
                  </label>
                  {!track.isPercussion && track.hasTablature && (
                    <select
                      className="compact-select"
                      value={staffMode}
                      disabled={!checked}
                      onChange={(e) =>
                        setTrackStaffMode(track.index, e.target.value as StaffDisplayMode)
                      }
                    >
                      <option value="both">五线+六线</option>
                      <option value="tab">仅六线谱</option>
                      <option value="standard">仅五线谱</option>
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="panel-section">
        <span className="section-title"><Ratio size={15} /> 成片画幅</span>
        <VideoModeButtons />
        <CanvasSize />
        <CanvasPosition />
      </section>

      <section className="panel-section">
        <span className="section-title"><Focus size={15} /> 滚谱与指示</span>
        <div className="segmented-control">
          <button type="button" className={visual.scrollMappingMode === 'measureUniform' ? 'is-active' : ''}
            title="同一小节内保持恒定滚谱速度" onClick={() => updateVisual({ scrollMappingMode: 'measureUniform' })}>
            小节内匀速
          </button>
          <button type="button" className={visual.scrollMappingMode === 'noteAligned' ? 'is-active' : ''}
            title="游标逐拍对准符头，跨小节线的留白平摊到两侧" onClick={() => updateVisual({ scrollMappingMode: 'noteAligned' })}>
            逐音符对位
          </button>
        </div>
        <IndicatorControls />
      </section>

      <section className="panel-section">
        <span className="section-title"><Palette size={15} /> 色彩与高亮</span>
        <div className="preset-row">
          <button type="button" className={'btn-chip' + (visual.themePreset === 'lightPaper' ? ' is-active' : '')}
            onClick={() => applyThemePreset('lightPaper')}>亮色白底黑谱</button>
          <button type="button" className={'btn-chip' + (visual.themePreset === 'darkStudio' ? ' is-active' : '')}
            onClick={() => applyThemePreset('darkStudio')}>暗色深底白谱</button>
        </div>
        <div className="color-pickers">
          {swatch('staffLineColor', '谱线')}
          {swatch('noteAndTabColor', '音符品格')}
          {swatch('cursorColor', '游标')}
          {strip ? swatch('backdropCardColor', '衬底') : swatch('backgroundColor', '背景')}
          {swatch('highlightColor', '高亮')}
        </div>
        {strip && <Slider label="横条衬底不透明度" name="overlayBackdropOpacity"
          value={Math.round(visual.overlayBackdropOpacity * 100)}
          onValue={(v, commit) => updateVisual({ overlayBackdropOpacity: v / 100 }, commit)} />}
        <label className="checkbox-label">
          <input type="checkbox" checked={visual.showMeasureHighlight}
            onChange={e => updateVisual({ showMeasureHighlight: e.target.checked })} />
          高亮当前小节
        </label>
        {visual.showMeasureHighlight && <Slider name="highlightOpacity" label="高亮不透明度"
          value={Math.round(highlightOpacity * 100)} onValue={(v, commit) => updateVisual({
            themePreset: 'custom', highlightColor: withOpacity(visual.highlightColor, v / 100)
          }, commit)} />}
      </section>
    </>
  );
}
