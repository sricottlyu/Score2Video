import * as alphaTab from '@coderline/alphatab';
import type { LoadedScoreBundle } from '@core/score/scoreLoader';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { buildSpatialMap } from '@core/spatial/spatialMap';
import { assertScoreSvg, type ScoreChunk, type ScoreGeometry } from '@core/video/sheet';

function horizontalSettings() {
  const settings = new alphaTab.Settings();
  settings.core.engine = 'svg';
  settings.core.fontDirectory = './font/';
  settings.display.layoutMode = alphaTab.LayoutMode.Horizontal;
  settings.display.padding = [28, 40, 28, 40];
  settings.player.enablePlayer = false;
  return settings;
}

// 对轨核对窗口需要后台分页，主画面则复用一份完整的矢量排版。
export function createScoreApi(hostEl: HTMLElement) {
  const settings = horizontalSettings();
  settings.core.enableLazyLoading = true;
  settings.core.useWorkers = true;
  return new alphaTab.AlphaTabApi(hostEl, settings);
}

export function readScoreLayout(
  api: alphaTab.AlphaTabApi, hostEl: HTMLElement, scoreBundle: LoadedScoreBundle,
  { measures, visual }: Pick<EditableProjectSnapshot, 'measures' | 'visual'>
) {
  if (!api.boundsLookup) return null;
  return {
    ...geometry(api.boundsLookup, scoreBundle, hostEl.offsetHeight),
    spatial: buildSpatialMap(api.boundsLookup, measures, visual.scrollMappingMode)
  };
}

function geometry(bounds: alphaTab.rendering.BoundsLookup, scoreBundle: LoadedScoreBundle, rawHeight: number): ScoreGeometry {
  let minSysTop = Number.POSITIVE_INFINITY;
  let maxSysBottom = 0;
  for (const sys of bounds.staffSystems) {
    minSysTop = Math.min(minSysTop, sys.realBounds.y, sys.visualBounds.y);
    maxSysBottom = Math.max(
      maxSysBottom,
      sys.realBounds.y + sys.realBounds.h,
      sys.visualBounds.y + sys.visualBounds.h
    );
  }
  const height = Math.max(maxSysBottom, rawHeight);
  const band =
    Number.isFinite(minSysTop) && maxSysBottom > minSysTop
      ? { top: minSysTop, bottom: maxSysBottom }
      : null;

  const firstSys = bounds.staffSystems[0];
  const firstMasterBar = firstSys?.bars[0];
  const badges: ScoreGeometry['badges'] = [];
  if (firstMasterBar) {
    const trackSpanMap = new Map<number, { minY: number; maxY: number }>();
    for (const barBounds of firstMasterBar.bars) {
      const trackIdx = barBounds.bar.staff.track.index;
      const topY = barBounds.realBounds.y;
      const bottomY = barBounds.realBounds.y + barBounds.realBounds.h;
      const prev = trackSpanMap.get(trackIdx);
      if (!prev) {
        trackSpanMap.set(trackIdx, { minY: topY, maxY: bottomY });
      } else {
        prev.minY = Math.min(prev.minY, topY);
        prev.maxY = Math.max(prev.maxY, bottomY);
      }
    }

    for (const [trackIdx, span] of trackSpanMap.entries()) {
      const meta = scoreBundle.tracks.find((t) => t.index === trackIdx);
      if (meta) {
        badges.push({
          shortName: meta.shortName,
          yCenter: 0.5 * (span.minY + span.maxY)
        });
      }
    }
  }
  return { height, band, badges };
}

export function engrave(
  scoreBundle: LoadedScoreBundle, visibleTrackIndices: number[],
  trackStaffModes: EditableProjectSnapshot['trackStaffModes'], staffLineColor: string, noteAndTabColor: string
): ScoreGeometry & { chunks: ScoreChunk[]; bounds: alphaTab.rendering.BoundsLookup; fontSize: number } {
  const settings = horizontalSettings();
  settings.core.useWorkers = false;
  settings.core.enableLazyLoading = false;
  settings.display.barCountPerPartial = 6;
  const score = scoreBundle.unrolledScore;
  for (const track of score.tracks) {
    const mode = trackStaffModes[track.index] ?? 'both';
    for (const staff of track.staves) {
      if (staff.isPercussion) {
        staff.showStandardNotation = true;
        staff.showTablature = false;
        continue;
      }
      if (staff.isStringed) {
        staff.showTablature = mode === 'both' || mode === 'tab';
        staff.showStandardNotation = mode === 'both' || mode === 'standard';
      } else {
        staff.showStandardNotation = true;
        staff.showTablature = false;
      }
    }
  }

  const res = settings.display.resources;
  const staffColor = alphaTab.model.Color.fromJson(staffLineColor);
  const noteColor = alphaTab.model.Color.fromJson(noteAndTabColor);
  if (staffColor) {
    res.staffLineColor = staffColor;
    res.barSeparatorColor = staffColor;
  }
  if (noteColor) {
    res.mainGlyphColor = noteColor;
    res.secondaryGlyphColor = noteColor;
    res.scoreInfoColor = noteColor;
    res.barNumberColor = noteColor;
  }

  const renderer = new alphaTab.rendering.ScoreRenderer(settings);
  renderer.width = 1920;
  const chunks: ScoreChunk[] = [];
  let height = 0;
  let failure: Error | undefined;
  renderer.error.on(error => { failure = error; });
  renderer.partialRenderFinished.on(({ x, y, width, height, renderResult }) => {
    if (typeof renderResult === 'string') chunks.push({ x, y, width, height, svg: renderResult });
  });
  renderer.renderFinished.on(result => { height = result.totalHeight; });
  try {
    renderer.renderScore(score, visibleTrackIndices);
    if (failure) throw failure;
    const bounds = renderer.boundsLookup;
    if (!bounds?.staffSystems.length || !chunks.length) throw new Error('没有可绘制的谱面。');
    for (const chunk of chunks) assertScoreSvg(chunk.svg);
    chunks.sort((a, b) => a.x - b.x);
    const geometryData = geometry(bounds, scoreBundle, height);
    return { ...geometryData, chunks, bounds, fontSize: res.engravingSettings.musicFontSize };
  } finally {
    renderer.destroy();
  }
}
