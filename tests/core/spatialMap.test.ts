import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { loadAndPrepareAlphaTex } from '@core/score/scoreLoader';
import { buildSpatialMap } from '@core/spatial/spatialMap';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';

function renderWithBounds(tex: string, trackIndices?: number[]) {
  const bundle = loadAndPrepareAlphaTex(tex);
  const settings = new alphaTab.Settings();
  settings.core.engine = 'svg';
  settings.display.layoutMode = alphaTab.LayoutMode.Horizontal;
  settings.display.scale = 1.0;
  settings.display.padding = [28, 40, 28, 40];

  const renderer = new alphaTab.rendering.ScoreRenderer(settings);
  renderer.width = 1200;
  let boundsLookup: alphaTab.rendering.BoundsLookup | null = null;
  renderer.postRenderFinished.on(() => {
    boundsLookup = renderer.boundsLookup;
  });

  const tracks = trackIndices ?? bundle.tracks.map((t) => t.index);
  renderer.renderScore(bundle.unrolledScore, tracks);
  if (!boundsLookup) {
    throw new Error('AlphaTab 未产出有效的 BoundsLookup');
  }

  return {
    bundle,
    boundsLookup: boundsLookup as alphaTab.rendering.BoundsLookup
  };
}

describe('spatialMap 双模式横向滚谱空间映射', () => {
  it('measureUniform 模式在同一小节内保持严格恒定速度，跨小节连续且全小节休止不偏心', () => {
    const tex = `
\\tempo (120)
\\track ("Lead Guitar" "Gtr")
\\staff {score tabs}
0.6.2 3.6.8 5.6.8 7.6.16 8.6.16 7.6.16 5.6.16 |
r.1 |
\\ts 3 4 2.5.4 4.5.8 5.5.8 7.5.4 |
0.6.1
\\track ("Drums" "Drums")
\\staff {score}
\\instrument (percussion)
\\articulation defaults
kickhit.4 snarehit.4 kickhit.4 snarehit.4 |
r.1 |
\\ts 3 4 kickhit.4 snarehit.4 snarehit.4 |
kickhit.1
`;
    const { bundle, boundsLookup } = renderWithBounds(tex);
    const map = buildSpatialMap(boundsLookup, bundle.measures, 'measureUniform');

    // 验证每个小节内部的瞬时速度完全恒定（误差 < 1e-4）
    for (const m of bundle.measures) {
      const step = m.durationBeats / 8;
      const velocities: number[] = [];
      for (let k = 0; k < 8; k++) {
        const b1 = m.startBeat + k * step;
        const b2 = b1 + step;
        velocities.push((map.beatToX(b2) - map.beatToX(b1)) / step);
      }
      for (const v of velocities) {
        expect(v).toBeCloseTo(velocities[0], 4);
        expect(v).toBeGreaterThan(0);
      }
    }

    // 跨小节线连续无跳变
    for (let i = 1; i < bundle.measures.length; i++) {
      const boundary = bundle.measures[i].startBeat;
      expect(
        Math.abs(map.beatToX(boundary + 1e-6) - map.beatToX(boundary - 1e-6))
      ).toBeLessThan(0.05);
    }

    // 常规多拍小节（第 0、2 小节）起点精确踩在第 1 拍符头中心 onNotesX
    const mb0 = boundsLookup.findMasterBarByIndex(0)!;
    const mb2 = boundsLookup.findMasterBarByIndex(2)!;
    expect(map.beatToX(bundle.measures[0].startBeat)).toBeCloseTo(
      mb0.bars[0].beats[0].onNotesX,
      2
    );
    expect(map.beatToX(bundle.measures[2].startBeat)).toBeCloseTo(
      mb2.bars[0].beats[0].onNotesX,
      2
    );

    // 全小节休止符（第 1 小节）采用左对齐保护，不会被 alphaTab 居中休止坐标拖偏到小节正中
    const mb1 = boundsLookup.findMasterBarByIndex(1)!;
    const bar1CenterX = mb1.realBounds.x + mb1.realBounds.w / 2;
    expect(map.beatToX(bundle.measures[1].startBeat)).toBeLessThan(bar1CenterX - 5);
  });

  it('noteAligned 模式恢复小节第 1 拍对位并把跨小节留白速度峰值平摊至小节前后衔接区', () => {
    const { bundle, boundsLookup } = renderWithBounds(DEMO_ROCK_SCORE_TEX);
    const map = buildSpatialMap(boundsLookup, bundle.measures, 'noteAligned');

    // 第 0 小节第 1 拍应精确落在第 1 拍音符符头位置（跳过谱号和 4/4 拍号，不再回落到 barRect.x + 8）
    const mb0 = boundsLookup.findMasterBarByIndex(0)!;
    const bar0Beat0OnX = mb0.bars[0].beats[0].onNotesX;
    expect(map.beatToX(0)).toBeCloseTo(bar0Beat0OnX, 2);
    expect(map.beatToX(0)).toBeGreaterThan(mb0.realBounds.x + 25);

    // 小节内部非跨界音符保持逐音符精确对位（以第 0 小节中间拍 1.0, 2.0, 3.0 为例）
    for (const beatIdx of [2, 4, 6]) {
      const beatObj = mb0.bars[0].beats[beatIdx];
      const beatPos = beatObj.beat.playbackStart / 960;
      expect(map.beatToX(beatPos)).toBeCloseTo(beatObj.onNotesX, 2);
    }

    // 跨小节线连续无跳变
    for (let i = 1; i < bundle.measures.length; i++) {
      const boundary = bundle.measures[i].startBeat;
      expect(
        Math.abs(map.beatToX(boundary + 1e-6) - map.beatToX(boundary - 1e-6))
      ).toBeLessThan(0.05);
    }

    // 验证第 0 -> 第 1 小节跨小节线处的留白平摊效果：
    // 原始未平摊的跨线速度 = (bar1Beat0OnX - bar0LastBeatOnX) / 0.5
    const mb1 = boundsLookup.findMasterBarByIndex(1)!;
    const bar0LastOnX = mb0.bars[0].beats[mb0.bars[0].beats.length - 1].onNotesX;
    const bar1FirstOnX = mb1.bars[0].beats[0].onNotesX;
    const rawCrossVel = (bar1FirstOnX - bar0LastOnX) / 0.5;

    const vCrossLeft = (map.beatToX(4.0) - map.beatToX(3.5)) / 0.5;
    const vCrossRight = (map.beatToX(4.5) - map.beatToX(4.0)) / 0.5;
    const vSteadyInBar0 = (map.beatToX(3.5) - map.beatToX(3.0)) / 0.5;

    // 跨线前的速度峰值必须显著下降，且由后半个半拍（4.0 -> 4.5）协同吸收一部分头部留白位移
    expect(vCrossLeft).toBeLessThan(rawCrossVel - 1);
    expect(vCrossRight).toBeGreaterThan(vSteadyInBar0);

    // 同时保证第 1 小节第 1 拍响起时游标仍在首个音符视觉包围盒左缘以内（未漂出符头区间）
    const minVisualX = Math.min(...mb1.bars.map((b) => b.beats[0].visualBounds.x));
    expect(map.beatToX(4.0)).toBeGreaterThanOrEqual(minVisualX - 0.1);
    expect(map.beatToX(4.0)).toBeLessThanOrEqual(bar1FirstOnX + 0.01);
  });

  it('xToBeat 与 beatToX 在匀速与逐音符双模式下均保持精确往返反查与边界钳位', () => {
    const { bundle, boundsLookup } = renderWithBounds(DEMO_ROCK_SCORE_TEX);
    for (const mode of ['measureUniform', 'noteAligned'] as const) {
      const map = buildSpatialMap(boundsLookup, bundle.measures, mode);
      expect(map.xToBeat(map.startScoreX - 50)).toBe(0);
      expect(map.xToBeat(map.endScoreX + 50)).toBeCloseTo(36, 4);

      for (const sampleBeat of [0, 1.5, 4, 9.25, 16, 23.75, 32]) {
        const px = map.beatToX(sampleBeat);
        expect(map.xToBeat(px)).toBeCloseTo(sampleBeat, 3);
      }
    }
  });
});
