import { describe, expect, it } from 'vitest';
import { parseS2vProject, S2V_PROJECT_VERSION, S2V_PROJECT_FORMAT } from '@core/project/s2vProjectFile';
import { defaultSound } from '@core/audio/mixSettings';
import { canvasSettings, outputSettings } from '@core/video/settings';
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
