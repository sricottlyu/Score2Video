import { meterDisplay } from '../audio/meterDisplay';
import type { ProjectTiming } from '../project/projectTiming';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { computePlayheadViewport } from '../spatial/playheadChoreography';
import { spatialFromData, type SpatialData } from '../spatial/spatialMap';
import { videoLayout } from './layout';
import type { ScoreChunk, ScoreGeometry } from './sheet';

export interface VideoSheet extends ScoreGeometry {
  map: SpatialData;
  chunks: ScoreChunk[];
  fontSize: number;
}

export type VideoScene = ReturnType<typeof createScene>;
export type VideoFrame = ReturnType<VideoScene['at']>;

// 时间、谱面、画布依次换算。手动翻谱仅向编辑视口传入额外横移量。
export function createScene(
  sheet: VideoSheet, snapshot: EditableProjectSnapshot, timing: Pick<ProjectTiming, 'tempoEngine' | 'scoreEndTimeSec'>
) {
  const { tempoEngine: tempo, scoreEndTimeSec } = timing;
  const { visual } = snapshot;
  const layout = videoLayout(sheet, snapshot);
  const { scale, width, inset } = layout;
  const spatial = spatialFromData(sheet.map);
  const startScoreX = spatial.startScoreX * scale + inset;
  const endScoreX = spatial.endScoreX * scale + inset;
  const totalScoreWidth = spatial.totalWidth * scale + 2 * inset;
  const maxScroll = Math.max(0, totalScoreWidth - width);

  function at(time: number, manualScroll?: number) {
    const beat = tempo.timeSecToBeat(time);
    const scoreX = spatial.beatToX(beat) * scale + inset;
    const view = computePlayheadViewport({
      scoreX, startScoreX, endScoreX, totalScoreWidth, viewportWidth: width,
      anchorRatio: visual.anchorRatio, musicTimeSec: time, scoreEndTimeSec
    });
    const scroll = manualScroll === undefined ? view.scrollX : Math.min(maxScroll, Math.max(0, manualScroll));
    const cursor = manualScroll === undefined ? view.cursorX : scoreX - scroll;
    const shift = scroll - inset;
    const measure = visual.showMeasureHighlight
      ? spatial.getMeasureHighlight(tempo.holds.atTime(time) ? Math.max(0, beat - 1e-6) : beat) : null;
    // 高亮属于谱纸底色，成片和预览都先铺底色再绘制谱片。
    const highlight = measure && {
      unrolledMeasureIndex: measure.unrolledMeasureIndex, x: measure.x * scale - shift, width: measure.width * scale
    };
    return {
      scroll, shift, cursor, highlight, meter: meterDisplay(tempo, snapshot, time),
      detached: Math.abs(view.scrollX - scroll) > 1
    };
  }

  function timeAt(x: number, scroll: number) {
    return tempo.beatToTimeSec(spatial.xToBeat((x + scroll - inset) / scale));
  }
  return { layout, sheet, visual, maxScroll, at, timeAt };
}
