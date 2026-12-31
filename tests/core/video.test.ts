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

function layoutFor(videoMode: 'fullscreen' | 'overlayStrip', canvas: ReturnType<typeof canvasSettings>) {
  return videoLayout(score, { visual: appearance({ videoMode, canvas }), sound: defaultSound(), countInEnabled: true });
}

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
  it('贴底和紧凑横条的拍灯留在衬底内，独立留白不会盖住谱面', () => {
    for (const compact of [true, false]) {
      for (const meterPosition of ['top', 'bottom']) {
        const l = layoutFor('overlayStrip', canvasSettings({ compact, meterPosition, stripHeight: 180, meterSize: 200 }));
        expect(l.meterHeight).toBeGreaterThan(0);
        expect(l.meterTop).toBeGreaterThanOrEqual(l.stripTop);
        expect(l.meterTop + l.meterHeight).toBeLessThanOrEqual(l.stripTop + l.stripHeight);
        if (meterPosition === 'top') expect(l.meterTop + l.meterHeight).toBeLessThanOrEqual(l.y);
        else expect(l.meterTop).toBeGreaterThanOrEqual(l.y + score.height * l.scale - 1e-6);
      }
    }
    const visual = appearance({ videoMode: 'overlayStrip', canvas: { scale: 100 } });
    const sound = defaultSound();
    sound.songMode = 'audio';
    expect(videoLayout(score, { visual, sound, countInEnabled: false }).height).toBe(score.height);
  });
  it('竖屏与自定义画幅只切换谱条裁边时，字号与横向比例保持一致', () => {
    for (const [width, height] of [[1080, 1920], [1024, 768], [1920, 1080]]) {
      const full = layoutFor('overlayStrip', canvasSettings({ width, height, compact: false }));
      const compact = layoutFor('overlayStrip', canvasSettings({ width, height, compact: true }));
      expect(compact.scale).toBeCloseTo(full.scale);
      expect(compact.height).toBe(full.stripHeight);
      expect(compact.y).toBeCloseTo(full.y - full.stripTop);
      expect(compact.inset).toBe(full.inset);
      expect(compact.meterHeight).toBe(full.meterHeight);
    }
  });
  it('1080p 和 4K 使用相同构图', () => {
    const a = layoutFor('fullscreen', canvasSettings());
    const b = layoutFor('fullscreen', canvasSettings({ width: 3840, height: 2160 }));
    expect(a.width).toBe(1920);
    expect(b.scale).toBeCloseTo(a.scale * 2);
    expect(b.y).toBeCloseTo(a.y * 2);
    expect(b.inset).toBe(a.inset * 2);
  });
  it('自动紧凑、完整画幅贴底、固定高度和竖屏均完整容纳总谱', () => {
    const compact = layoutFor('overlayStrip', canvasSettings({ scale: 100 }));
    expect(compact.height % 2).toBe(0);
    expect(compact.height).toBeLessThan(1080);
    const full = layoutFor('overlayStrip', canvasSettings({ compact: false, scale: 100 }));
    expect(full.height).toBe(1080);
    expect(full.stripTop + full.stripHeight).toBe(1080);
    expect(full.stripHeight).toBe(compact.height);
    const small = layoutFor('overlayStrip', canvasSettings({ stripHeight: 180 }));
    expect(small.reduced).toBe(true);
    expect(small.height).toBe(180);
    const portrait = layoutFor('fullscreen', canvasSettings({ width: 1080, height: 1920 }));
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
