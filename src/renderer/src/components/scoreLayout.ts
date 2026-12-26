import * as alphaTab from '@coderline/alphatab';
import type { LoadedScoreBundle } from '@core/score/scoreLoader';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { buildSpatialMap } from '@core/spatial/spatialMap';

interface TrackBadgeLayout {
  shortName: string;
  yCenter: number;
}

export function createScoreApi(hostEl: HTMLElement, options: { useWorkers?: boolean; lazy?: boolean } = {}) {
  const settings = new alphaTab.Settings();
  settings.core.engine = 'svg';
  settings.core.fontDirectory = './font/';
  settings.core.enableLazyLoading = options.lazy ?? false;
  settings.core.useWorkers = options.useWorkers ?? false;
  settings.display.layoutMode = alphaTab.LayoutMode.Horizontal;
  settings.display.scale = 1.0;
  settings.display.padding = [28, 40, 28, 40];
  settings.player.enablePlayer = false;

  return new alphaTab.AlphaTabApi(hostEl, settings);
}

// 排版完成时采集一次分片范围和轨道位置，播放和翻谱直接读取。
export function readScoreLayout(
  api: alphaTab.AlphaTabApi, hostEl: HTMLElement, scoreBundle: LoadedScoreBundle,
  { measures, visual }: Pick<EditableProjectSnapshot, 'measures' | 'visual'>
) {
  if (!api.boundsLookup) return null;
  const spatial = buildSpatialMap(
    api.boundsLookup,
    measures,
    visual.scrollMappingMode
  );

  let minSysTop = Number.POSITIVE_INFINITY;
  let maxSysBottom = 0;
  for (const sys of api.boundsLookup.staffSystems) {
    minSysTop = Math.min(minSysTop, sys.realBounds.y, sys.visualBounds.y);
    maxSysBottom = Math.max(
      maxSysBottom,
      sys.realBounds.y + sys.realBounds.h,
      sys.visualBounds.y + sys.visualBounds.h
    );
  }
  const height = Math.max(maxSysBottom, hostEl.offsetHeight);
  const band =
    Number.isFinite(minSysTop) && maxSysBottom > minSysTop
      ? { top: minSysTop, bottom: maxSysBottom }
      : null;

  // 采集横向 SVG 分片盒模型供视口裁剪提速使用
  const rawSvgs = Array.from(hostEl.querySelectorAll<HTMLElement>('.at-surface-svg'));
  const chunks = rawSvgs
    .map((el) => {
      const left = el.offsetLeft;
      const widthVal = el.offsetWidth;
      return {
        el,
        left,
        right: left + widthVal,
        visible: true
      };
    })
    .filter((chunk) => chunk.right > chunk.left);

  const firstSys = api.boundsLookup.staffSystems[0];
  const firstMasterBar = firstSys?.bars[0];
  const badges: TrackBadgeLayout[] = [];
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
  return { spatial, height, band, chunks, badges };
}

export function renderScore(
  api: alphaTab.AlphaTabApi, scoreBundle: LoadedScoreBundle, snapshot: EditableProjectSnapshot
) {
  const { visual, visibleTrackIndices, trackStaffModes } = snapshot;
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

  const res = api.settings.display.resources;
  const staffColor = alphaTab.model.Color.fromJson(visual.staffLineColor);
  const noteColor = alphaTab.model.Color.fromJson(visual.noteAndTabColor);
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

  api.updateSettings();
  const renderTracks = visibleTrackIndices.length > 0 ? visibleTrackIndices : [0];
  api.renderScore(score, renderTracks);
}
