import {
  AudioLines,
  FileMusic,
  FolderOpen,
  Layers,
  Palette,
  RotateCcw,
  RotateCw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { type StaffDisplayMode } from '@core/score/scoreLoader';
import { useProjectStore } from '@renderer/store/projectStore';

/**
 * 右侧控制与外观设置面板：管理曲谱与工程存取、渐进式外部音频对轨、轨道与谱表模式、初始速度/拍号及双模式视觉参数
 */
export function InspectorPanel() {
  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const fileName = useProjectStore((s) => s.fileName);
  const loadError = useProjectStore((s) => s.loadError);
  const statusNotice = useProjectStore((s) => s.statusNotice);
  const initialBpmDetected = useProjectStore((s) => s.initialBpmDetected);
  const snapshot = useProjectStore((s) => s.snapshot);
  const isDecodingAudio = useProjectStore((s) => s.isDecodingAudio);
  const canUndo = useProjectStore((s) => s.canUndo);
  const canRedo = useProjectStore((s) => s.canRedo);

  const clearNotice = useProjectStore((s) => s.clearNotice);
  const loadScoreBytes = useProjectStore((s) => s.loadScoreBytes);
  const loadDemoScore = useProjectStore((s) => s.loadDemoScore);
  const saveProjectToDisk = useProjectStore((s) => s.saveProjectToDisk);
  const openProjectFromDisk = useProjectStore((s) => s.openProjectFromDisk);
  const toggleTrackVisibility = useProjectStore((s) => s.toggleTrackVisibility);
  const setTrackStaffMode = useProjectStore((s) => s.setTrackStaffMode);
  const setInitialBpm = useProjectStore((s) => s.setInitialBpm);
  const setOpeningTimeSignature = useProjectStore((s) => s.setOpeningTimeSignature);
  const setCountInEnabled = useProjectStore((s) => s.setCountInEnabled);
  const setCountInBars = useProjectStore((s) => s.setCountInBars);
  const importExternalAudioBytes = useProjectStore((s) => s.importExternalAudioBytes);
  const setExternalAudioEnabled = useProjectStore((s) => s.setExternalAudioEnabled);
  const removeExternalAudio = useProjectStore((s) => s.removeExternalAudio);
  const setExternalAudioOffsetSec = useProjectStore((s) => s.setExternalAudioOffsetSec);
  const setExternalAudioGainDb = useProjectStore((s) => s.setExternalAudioGainDb);
  const setKeepPreZeroAudio = useProjectStore((s) => s.setKeepPreZeroAudio);
  const setExternalAudioTrim = useProjectStore((s) => s.setExternalAudioTrim);
  const beginInteractiveEdit = useProjectStore((s) => s.beginInteractiveEdit);
  const commitInteractiveEdit = useProjectStore((s) => s.commitInteractiveEdit);
  const updateVisual = useProjectStore((s) => s.updateVisual);
  const applyThemePreset = useProjectStore((s) => s.applyThemePreset);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);

  const handleOpenScore = async () => {
    if (window.score2videoApi) {
      const payload = await window.score2videoApi.openScoreDialog();
      if (payload) {
        loadScoreBytes(payload.bytes, payload.fileName, payload.filePath);
      }
      return;
    }

    // 浏览器调试环境兜底选择器
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.gp,.gpx,.gp5,.gp4,.gp3,.musicxml,.xml,.mxl';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      loadScoreBytes(new Uint8Array(buf), file.name, null);
    };
    input.click();
  };

  const handleOpenAudio = async () => {
    if (!scoreBundle) return;
    if (window.score2videoApi) {
      const payload = await window.score2videoApi.openAudioDialog();
      if (payload) {
        await importExternalAudioBytes(payload.bytes, payload.fileName, payload.filePath);
      }
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.wav,.mp3,.flac,.ogg,.aac,.m4a';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      await importExternalAudioBytes(new Uint8Array(buf), file.name, null);
    };
    input.click();
  };

  const { visual, externalAudio } = snapshot;

  return (
    <aside className="inspector-panel">
      {/* 顶部导入与撤回工具栏 */}
      <section className="panel-section">
        <div className="panel-section-header">
          <span className="section-title">
            <FileMusic size={15} /> 曲谱工程
          </span>
          <div className="history-actions">
            <button
              type="button"
              className="icon-btn"
              title="撤回 (Ctrl+Z)"
              disabled={!canUndo}
              onClick={undo}
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="重做 (Ctrl+Y)"
              disabled={!canRedo}
              onClick={redo}
            >
              <RotateCw size={14} />
            </button>
          </div>
        </div>

        <div className="btn-row">
          <button type="button" className="btn-primary flex-1" onClick={() => void handleOpenScore()}>
            导入曲谱文件
          </button>
          <button type="button" className="btn-secondary" onClick={loadDemoScore} title="加载内置摇滚演示">
            <Sparkles size={14} /> 示例
          </button>
        </div>

        <div className="btn-row">
          <button
            type="button"
            className="btn-secondary flex-1"
            onClick={() => void openProjectFromDisk()}
            title="打开已保存的 .s2v 工程存档"
          >
            <FolderOpen size={13} /> 打开工程
          </button>
          <button
            type="button"
            className="btn-secondary flex-1"
            disabled={!scoreBundle}
            onClick={() => void saveProjectToDisk()}
            title="保存为 .s2v 工程文件 (Ctrl+S)"
          >
            <Save size={13} /> 保存工程
          </button>
        </div>

        {fileName && (
          <div className="file-meta-card">
            <div className="file-name">{fileName}</div>
            <div className="file-sub">
              {scoreBundle?.title}
              {scoreBundle ? ` · 展开后 ${scoreBundle.measures.length} 小节` : ''}
            </div>
          </div>
        )}

        {statusNotice && (
          <div className="alert-banner alert-info">
            <span>{statusNotice}</span>
            <button type="button" className="alert-close-btn" onClick={clearNotice}>
              <X size={12} />
            </button>
          </div>
        )}
        {loadError && <div className="alert-banner alert-error">{loadError}</div>}
      </section>

      {/* 外部参考音频对轨与负时间裁剪（严格按前置条件渐进呈现） */}
      {scoreBundle && (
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
                onClick={() => void handleOpenAudio()}
              >
                {isDecodingAudio ? '正在解析音频波形...' : '导入外部音频 (WAV / MP3 / FLAC...)'}
              </button>
              <div className="panel-hint-text">
                导入伴奏或乐队实录后，将在时间轴展开波形，并解锁 1ms 起始偏移与负时间裁剪功能。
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
                      onClick={() => void handleOpenAudio()}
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

                  <div className="slider-field">
                    <div className="slider-header">
                      <span>音频音量增益</span>
                      <span className="gain-readout-row">
                        {Math.abs(externalAudio.gainDb) > 0.01 && (
                          <button
                            type="button"
                            className="btn-link-sm"
                            onClick={() => setExternalAudioGainDb(0, true)}
                            title="恢复 0.0 dB 原音音量"
                          >
                            归零
                          </button>
                        )}
                        <strong>
                          {externalAudio.gainDb > 0 ? '+' : ''}
                          {externalAudio.gainDb.toFixed(1)} dB
                        </strong>
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-24}
                      max={12}
                      step={0.5}
                      value={externalAudio.gainDb}
                      onPointerDown={beginInteractiveEdit}
                      onChange={(e) => setExternalAudioGainDb(Number(e.target.value), false)}
                      onPointerUp={commitInteractiveEdit}
                      onDoubleClick={() => setExternalAudioGainDb(0, true)}
                      title="调节外置音频音量增益 (-24dB ~ +12dB)，双击可快速归零"
                    />
                  </div>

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
      )}

      {/* 速度与拍号基础参数 */}
      {scoreBundle && (
        <section className="panel-section">
          <div className="panel-section-header">
            <span className="section-title">
              <Sliders size={15} /> 初始速度与拍号
            </span>
          </div>

          {!initialBpmDetected && snapshot.initialBpm === null && (
            <div className="alert-banner alert-warn">
              未能从曲谱识别到初始速度，请手动填写 BPM 以保证滚谱速率准确。
            </div>
          )}

          <div className="field-grid-2">
            <label className="field-label">
              <span>初始 BPM</span>
              <input
                type="number"
                min={10}
                max={500}
                step={0.5}
                placeholder="待填写"
                value={snapshot.initialBpm !== null ? Number(snapshot.initialBpm.toFixed(2)) : ''}
                onChange={(e) => setInitialBpm(e.target.value)}
              />
            </label>

            <div className="field-label">
              <span>开头拍号</span>
              <div className="time-sig-row">
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={snapshot.openingNumerator}
                  onChange={(e) =>
                    setOpeningTimeSignature(Number(e.target.value), snapshot.openingDenominator)
                  }
                />
                <span>/</span>
                <select
                  value={snapshot.openingDenominator}
                  onChange={(e) =>
                    setOpeningTimeSignature(snapshot.openingNumerator, Number(e.target.value))
                  }
                >
                  {[2, 4, 8, 16].map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="toggle-row">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={snapshot.countInEnabled}
                onChange={(e) => setCountInEnabled(e.target.checked)}
              />
              <span>开头节拍器预备拍</span>
            </label>
            {snapshot.countInEnabled && (
              <select
                className="compact-select"
                value={snapshot.countInBars}
                onChange={(e) => setCountInBars(Number(e.target.value))}
              >
                <option value={1}>1 小节</option>
                <option value={2}>2 小节</option>
              </select>
            )}
          </div>
        </section>
      )}

      {/* 乐器轨道与谱表开关 */}
      {scoreBundle && (
        <section className="panel-section">
          <div className="panel-section-header">
            <span className="section-title">
              <Layers size={15} /> 渲染轨道与谱表 ({snapshot.visibleTrackIndices.length}/{scoreBundle.tracks.length})
            </span>
          </div>
          <div className="track-list">
            {scoreBundle.tracks.map((track) => {
              const checked = snapshot.visibleTrackIndices.includes(track.index);
              const staffMode = snapshot.trackStaffModes[track.index] ?? track.defaultStaffMode;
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
          <input
            type="range"
            min={10}
            max={50}
            step={1}
            value={Math.round(visual.anchorRatio * 100)}
            onChange={(e) => updateVisual({ anchorRatio: Number(e.target.value) / 100 })}
          />
        </label>

        {visual.videoMode === 'overlayStrip' && (
          <label className="slider-field">
            <div className="slider-header">
              <span>横条衬底不透明度</span>
              <strong>{Math.round(visual.overlayBackdropOpacity * 100)}%</strong>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(visual.overlayBackdropOpacity * 100)}
              onChange={(e) =>
                updateVisual({ overlayBackdropOpacity: Number(e.target.value) / 100 })
              }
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
            <input
              type="color"
              value={visual.staffLineColor}
              onChange={(e) =>
                updateVisual({ themePreset: 'custom', staffLineColor: e.target.value })
              }
            />
          </label>
          <label className="color-item">
            <span>音符品格</span>
            <input
              type="color"
              value={visual.noteAndTabColor}
              onChange={(e) =>
                updateVisual({ themePreset: 'custom', noteAndTabColor: e.target.value })
              }
            />
          </label>
          <label className="color-item">
            <span>游标</span>
            <input
              type="color"
              value={visual.cursorColor}
              onChange={(e) =>
                updateVisual({ themePreset: 'custom', cursorColor: e.target.value })
              }
            />
          </label>
        </div>
      </section>
    </aside>
  );
}
