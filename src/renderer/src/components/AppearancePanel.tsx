import { Layers, Palette } from 'lucide-react';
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

      {/* 画面模式与游标参数 */}
      <section className="panel-section">
        <div className="panel-section-header">
          <span className="section-title">
            <Palette size={15} /> 画面模式与样式
          </span>
        </div>

        <div className="segmented-control">
          <button
            type="button"
            className={visual.videoMode === 'fullscreen' ? 'is-active' : ''}
            onClick={() => updateVisual({ videoMode: 'fullscreen' })}
          >
            全屏视频模式
          </button>
          <button
            type="button"
            className={visual.videoMode === 'overlayStrip' ? 'is-active' : ''}
            onClick={() => updateVisual({ videoMode: 'overlayStrip' })}
          >
            透明叠加横条
          </button>
        </div>

        <div className="field-label">
          <span>滚谱对位模式</span>
          <div className="segmented-control">
            <button
              type="button"
              className={visual.scrollMappingMode === 'measureUniform' ? 'is-active' : ''}
              title="同一小节内保持严格恒定滚谱速度，视觉最平稳（推荐）"
              onClick={() => updateVisual({ scrollMappingMode: 'measureUniform' })}
            >
              小节内匀速
            </button>
            <button
              type="button"
              className={visual.scrollMappingMode === 'noteAligned' ? 'is-active' : ''}
              title="游标逐拍对准符头，并将跨小节线额外留白平摊到上一小节末尾与本小节开头"
              onClick={() => updateVisual({ scrollMappingMode: 'noteAligned' })}
            >
              逐音符对位
            </button>
          </div>
        </div>

        <label className="slider-field">
          <div className="slider-header">
            <span>游标巡航驻留位置</span>
            <strong>{Math.round(visual.anchorRatio * 100)}%</strong>
          </div>
          <EditInput
            type="range"
            name="anchorRatio"
            min={10}
            max={50}
            step={1}
            value={Math.round(visual.anchorRatio * 100)}
            onValue={(value, commit) => updateVisual({ anchorRatio: Number(value) / 100 }, commit)}
          />
        </label>

        {visual.videoMode === 'overlayStrip' && (
          <label className="slider-field">
            <div className="slider-header">
              <span>横条衬底不透明度</span>
              <strong>{Math.round(visual.overlayBackdropOpacity * 100)}%</strong>
            </div>
            <EditInput
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(visual.overlayBackdropOpacity * 100)}
              onValue={(value, commit) => updateVisual({ overlayBackdropOpacity: Number(value) / 100 }, commit)}
            />
          </label>
        )}

        <div className="toggle-stack">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={visual.showMeasureHighlight}
              onChange={(e) => updateVisual({ showMeasureHighlight: e.target.checked })}
            />
            <span>当前小节高亮底色框</span>
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={visual.showPinnedTrackBadges}
              onChange={(e) => updateVisual({ showPinnedTrackBadges: e.target.checked })}
            />
            <span>最左侧常驻轨道名角标</span>
          </label>
        </div>

        <div className="preset-row">
          <button
            type="button"
            className={`btn-chip ${visual.themePreset === 'lightPaper' ? 'is-active' : ''}`}
            onClick={() => applyThemePreset('lightPaper')}
          >
            亮色白底黑谱
          </button>
          <button
            type="button"
            className={`btn-chip ${visual.themePreset === 'darkStudio' ? 'is-active' : ''}`}
            onClick={() => applyThemePreset('darkStudio')}
          >
            暗色深底白谱
          </button>
        </div>

        <div className="color-pickers">
          <label className="color-item">
            <span>谱线</span>
            <EditInput
              type="color"
              value={visual.staffLineColor}
              onValue={(value, commit) => updateVisual({ themePreset: 'custom', staffLineColor: value }, commit)}
            />
          </label>
          <label className="color-item">
            <span>音符品格</span>
            <EditInput
              type="color"
              value={visual.noteAndTabColor}
              onValue={(value, commit) => updateVisual({ themePreset: 'custom', noteAndTabColor: value }, commit)}
            />
          </label>
          <label className="color-item">
            <span>游标</span>
            <EditInput
              type="color"
              value={visual.cursorColor}
              onValue={(value, commit) => updateVisual({ themePreset: 'custom', cursorColor: value }, commit)}
            />
          </label>
        </div>
      </section>
    </>
  );
}
