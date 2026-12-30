import { describe, expect, it } from 'vitest';
import { parseS2vProject, S2V_PROJECT_VERSION, S2V_PROJECT_FORMAT } from '@core/project/s2vProjectFile';
import { defaultSound } from '@core/audio/mixSettings';
import { canvasSettings, outputSettings } from '@core/video/settings';
import { appearance, withOpacity } from '@core/video/appearance';
import { createScene } from '@core/video/frame';
import { projectTiming } from '@core/project/projectTiming';
import { backdrop } from '@core/video/overlays';
import { videoLayout } from '@core/video/layout';

const score = { height: 640, band: { top: 40, bottom: 600 }, badges: [] };
const project = (version: number) => parseS2vProject(JSON.stringify({
  format: S2V_PROJECT_FORMAT, version, scoreSource: { kind: 'demo', embedded: 'YWJj' },
  snapshot: { measures: [{ numerator: 4, denominator: 4 }], sound: defaultSound(),
    output: { fps: 30, range: { kind: 'time', start: -1, end: 10 } },
    visual: { canvas: { width: 3840, height: 2160 }, videoMode: 'overlayStrip' } }
}));

describe('离线视频设置', () => {
  it('第五版使用画布默认值，第六版保留编辑设置', () => {
    expect(S2V_PROJECT_VERSION).toBe(6);
    expect(project(5).snapshot.visual.canvas).toEqual(canvasSettings());
    expect(project(6).snapshot.output).toMatchObject({ fps: 30, range: { kind: 'time', start: -1, end: 10 } });
    expect(project(6).snapshot.visual.canvas.width).toBe(3840);
  });
  it('忽略恶意或超限编码参数', () => {
    expect(outputSettings({ fps: 600, fullFormat: '-vf', quality: 'bad' })).toEqual(outputSettings());
    expect(canvasSettings({ width: 1921, height: -1, scale: Infinity })).toMatchObject({ width: 1922, height: 64 });
  });
  it('1080p 和 4K 使用相同构图', () => {
    const a = videoLayout(score, 'fullscreen', canvasSettings());
    const b = videoLayout(score, 'fullscreen', canvasSettings({ width: 3840, height: 2160 }));
    expect(a.width).toBe(1920);
    expect(b.scale).toBeCloseTo(a.scale * 2);
    expect(b.y).toBeCloseTo(a.y * 2);
    expect(b.inset).toBe(a.inset * 2);
  });
  it('自动紧凑、完整画幅贴底、固定高度和竖屏均完整容纳总谱', () => {
    const compact = videoLayout(score, 'overlayStrip', canvasSettings({ scale: 100 }));
    expect(compact.height % 2).toBe(0);
    expect(compact.height).toBeLessThan(1080);
    const full = videoLayout(score, 'overlayStrip', canvasSettings({ compact: false, scale: 100 }));
    expect(full.height).toBe(1080);
    expect(full.stripTop + full.stripHeight).toBe(1080);
    expect(full.stripHeight).toBe(compact.height);
    const small = videoLayout(score, 'overlayStrip', canvasSettings({ stripHeight: 180 }));
    expect(small.reduced).toBe(true);
    expect(small.height).toBe(180);
    const portrait = videoLayout(score, 'fullscreen', canvasSettings({ width: 1080, height: 1920 }));
    expect(portrait.width).toBe(1080);
    for (const layout of [compact, full, small, portrait]) {
      expect(layout.y).toBeGreaterThanOrEqual(0);
      expect(layout.y + score.height * layout.scale).toBeLessThanOrEqual(layout.height + 1e-6);
    }
  });
});

describe('同一排版的编辑预览与成片', () => {
  const measures = [0,1].map(i => ({ measureIndex: i, originalBarNumber: i + 1, startBeat: i * 4,
    durationBeats: 4, numerator: 4, denominator: 4, isPickup: false }));
  const snapshot = { ...project(6).snapshot, measures, keyframes: [{ id: 'start', beat: 0, rightBpm: 120 }],
    holds: [{ beat: 4, durationSec: 2 }], visual: appearance({ videoMode: 'overlayStrip' }) };
  const timing = projectTiming(snapshot);
  const map = {
    totalWidth: 3000, points: [{ beat: 0, x: 100 }, { beat: 8, x: 2900 }],
    measureEntries: measures.map((measure, i) => ({ measure, x: 100 + i * 1400, y: 40, width: 1400, height: 560 }))
  };
  const sheet = { ...score, fontSize: 36, chunks: [], map };
  const scene = createScene(sheet, snapshot, timing);

  it('开头和结尾不越界，翻谱不改变成片，读谱位置可逆', () => {
    expect(scene.at(-1).scroll).toBe(0);
    expect(scene.at(10).scroll).toBe(scene.maxScroll);
    const frame = scene.at(1.5);
    expect(frame.cursor).toBeCloseTo(480);
    expect(scene.timeAt(frame.cursor, frame.scroll)).toBeCloseTo(1.5);
    expect(scene.at(1.5, 0)).toMatchObject({ scroll: 0, detached: true });
    expect(scene.at(1.5)).toEqual(frame);
    const small = createScene({ ...sheet, map: { ...map, totalWidth: 800, points: [{ beat: 0, x: 100 },
      { beat: 8, x: 700 }] } }, snapshot, timing);
    expect(small.maxScroll).toBe(0);
    expect(small.at(1).cursor).toBeLessThan(small.at(4).cursor);
  });
  it('小节线上停留，恢复时才换高亮，序列化排版不改变游标', () => {
    expect(scene.at(2).highlight?.unrolledMeasureIndex).toBe(0);
    expect(scene.at(3.9).scroll).toBe(scene.at(2).scroll);
    expect(scene.at(4).highlight?.unrolledMeasureIndex).toBe(1);
    expect(createScene(structuredClone(sheet), snapshot, timing).at(4.5)).toEqual(scene.at(4.5));
  });
  it('规范化旧配色和不合法的背景，透明度只叠加一次', () => {
    expect(appearance({ highlightColor: 'rgba(56, 189, 248, 0.18)' }).highlightColor).toBe('#38bdf82e');
    expect(appearance({ backgroundColor: 'transparent' }).backgroundColor).toBe('#f4f4f2');
    expect(withOpacity('#fafafa00', .7)).toBe('#fafafab3');
    expect(backdrop(scene)).toEqual({ color: '#ffffffb3', top: 0, height: scene.layout.height });
  });
});
