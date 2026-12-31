import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultSound, trackMix, type AudioOptions } from '@core/audio/mixSettings';
import { prepareMix } from '@core/audio/mixPlan';
import { createOfflineMix } from '@core/audio/offlineMix';
import { projectTiming } from '@core/project/projectTiming';
import { parseS2vProject, S2V_PROJECT_FORMAT, type ExternalAudioSnapshot } from '@core/project/s2vProjectFile';
import { loadAndPrepareAlphaTex } from '@core/score/scoreLoader';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';

const demo = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
const options: AudioOptions = { source: 'mix', countClick: false, songClick: false };
const recording: ExternalAudioSnapshot = {
  enabled: true, filePath: null, fileName: '测试.wav', sampleRate: 48000, durationSec: 1,
  offsetSec: -0.25, keepPreZeroAudio: true, clipStartSec: -0.125, clipEndSec: 0.25, gainDb: 0
};
function project() {
  return parseS2vProject(JSON.stringify({
    format: S2V_PROJECT_FORMAT, version: 5, scoreSource: { embedded: 'YWJj' },
    snapshot: {
      measures: demo.measures, initialBpm: 120, keyframes: [], sound: defaultSound(),
      countInEnabled: true, countInBars: 1, visibleTrackIndices: [0]
    }
  })).snapshot;
}
function prepare(snapshot: ReturnType<typeof project>, config: Partial<AudioOptions> = {}) {
  return prepareMix(snapshot, demo, projectTiming(snapshot), { ...options, ...config });
}
function bank() {
  return Uint8Array.from(readFileSync('node_modules/@coderline/alphatab/dist/soundfont/sonivox.sf2')).buffer;
}
function noBank(): never { throw new Error('不应读取音源'); }

async function render(...args: Parameters<typeof createOfflineMix>) {
  const blocks: Float32Array[] = [];
  let length = 0;
  for await (const block of createOfflineMix(...args)) {
    blocks.push(block);
    length += block.length;
  }
  const samples = new Float32Array(length);
  let offset = 0;
  for (const block of blocks) {
    samples.set(block, offset);
    offset += block.length;
  }
  return samples;
}

function peak(samples: Float32Array) {
  return samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
}

describe('导出声源与工程开关', () => {
  it.each([
    { start: .002, end: .1, audible: true },
    { start: -.498, end: -.4, audible: true },
    { start: .035 - .4 / 48000, end: .035, audible: true },
    { start: .035, end: .1, audible: false },
    { start: .1, end: .5, audible: false },
    { start: .1, end: .5 + 1 / 48000, audible: false },
    { start: .1, end: .5 + 1.2 / 48000, audible: true }
  ])('仅拍声时预检与离线混音一致 · [$start, $end)', async ({ start, end, audible }) => {
    const s = project();
    s.sound.enabled = false;
    const mix = prepareMix(s, demo, projectTiming(s), {
      source: 'mix', countClick: start < 0, songClick: start >= 0
    }, { start, end });
    const samples = await render(mix, start, end, noBank);
    expect(peak(samples) > 0).toBe(audible);
    expect(mix.warnings.length === 0).toBe(audible);
  });

  it('单选关闭的声源会报错，工程混音既不打开总开关也不读取无关资源', async () => {
    const s = project();
    s.sound.enabled = false;
    expect(() => prepare(s, { source: 'recording' })).toThrow(/录音/);
    s.externalAudio = { ...recording, enabled: false };
    expect(() => prepare(s, { source: 'synth' })).toThrow(/开启.*合成/);
    expect(() => prepare(s, { source: 'recording' })).toThrow(/开启.*录音/);
    const mix = prepare(s);
    expect(mix.recording).toBeNull();
    expect(mix.plan.routes).toEqual([]);
    expect(mix.warnings.length).toBeGreaterThan(0);
    expect(peak(await render(mix, 0, 0.1, noBank))).toBe(0);
  });

  it('无声模式连拍声也关闭，所有模式都沿用工程尾点且不改写工程', async () => {
    const s = project();
    s.externalAudio = { ...recording, durationSec: 40, clipEndSec: 37 };
    const before = structuredClone(s);
    const silent = prepare(s, { source: 'silent', countClick: true, songClick: true });
    expect(silent.plan.clicks).toEqual([]);
    expect(silent.recording).toBeNull();
    expect(silent.warnings).toEqual([]);
    expect(peak(await render(silent, -0.5, 0.05, noBank))).toBe(0);
    expect(prepare(s, { source: 'synth' }).recording).toBeNull();
    expect(prepare(s, { source: 'recording' }).plan.routes).toEqual([]);
    for (const source of ['mix', 'synth', 'recording', 'silent'] as const) {
      expect(prepare(s, { source }).plan.end).toBe(37);
    }
    expect(s).toEqual(before);
  });

  it('仅加载已绑定且能发声的轨道，隐藏轨照常独奏，录音不受合成独奏及总增益影响', async () => {
    const s = project();
    s.externalAudio = { ...recording };
    s.sound.gainDb = -20;
    s.sound.tracks[0] = { ...trackMix(s.sound, 0), mute: true, binding: {
      mode: 'manual', font: { id: 'missing', name: '丢失音源' }, preset: { bank: 0, program: 0, name: '测试' }
    } };
    s.sound.tracks[1] = { ...trackMix(s.sound, 1), solo: true, gainDb: -20 };
    const mix = prepare(s);
    expect(mix.plan.routes.map(route => route.track)).toEqual([1]);
    expect(mix.plan.routes[0].gain).toBeCloseTo(0.01, 6);
    expect(mix.plan.events.length).toBeGreaterThan(0);
    expect(mix.plan.events.every(e => e.track === 1)).toBe(true);
    const pcm = await render(mix, -0.01, 0.05, ref => {
      if (ref.id !== 'builtin') throw new Error('读到了静音轨的音源');
      return bank();
    }, new Float32Array(96000).fill(0.25));
    expect(pcm[0]).toBe(0.25);
    expect(pcm.some(v => v !== 0.25)).toBe(true);
    s.sound.tracks[1].binding = { mode: 'none' };
    expect(prepare(s).plan.routes.map(route => route.track)).toEqual([2]);
  });

  it('只在实际需要时提示缺少录音或音源', async () => {
    const s = project();
    s.externalAudio = { ...recording };
    const rec = prepare(s, { source: 'recording' });
    await expect(render(rec, 0, 0.1, noBank)).rejects.toThrow(/录音/);
    expect(peak(await render(rec, 0.25, 0.3, noBank))).toBe(0);
    const synth = prepare(s, { source: 'synth' });
    expect(peak(await render(synth, -1, 0, noBank))).toBe(0);
    await expect(render(synth, 0, 0.1, () => new ArrayBuffer(0))).rejects.toThrow(/音源/);
  });

  it('已绑定的音色从音源库消失时给出定位提示，不能悄悄导出一条空轨', async () => {
    const s = project();
    s.sound.tracks[0] = { ...trackMix(s.sound, 0), solo: true, binding: {
      mode: 'manual', font: s.sound.font, preset: { bank: 119, program: 0, name: '不存在的预设' }
    } };
    await expect(render(prepare(s), 0, 0.1, bank)).rejects.toThrow(/音色.*119/);
  });
});

describe('48 kHz 交错立体声', () => {
  it('85 BPM 一拍覆盖 33883 个采样时刻，短于一个采样周期的选段也包含起点', async () => {
    const mix = prepare(project(), { source: 'silent' });
    expect((await render(mix, 0, 60 / 85, noBank)).length).toBe(2 * 33883);
    expect((await render(mix, -0.1 / 48000, 0, noBank)).length).toBe(2);
  });

  it('非整帧裁剪保留首个不早于入点的录音帧，并且读到出点前的最后一帧', async () => {
    const s = project();
    s.externalAudio = { ...recording, offsetSec: 0, clipStartSec: 1.2 / 48000, clipEndSec: 4.2 / 48000 };
    const mix = prepare(s, { source: 'recording' });
    const data = new Float32Array([0, 0, 1, -1, 0.25, 0, 0.5, 0, 0.75, 0, 1, -1]);
    const out = await render(mix, 0, 6 / 48000, noBank, data, 2);
    expect([...out]).toEqual([0, 0, 0, 0, 0.25, 0, 0.5, 0, 0.75, 0, 0, 0]);
    const cut = await render(mix, 1.2 / 48000, 4.2 / 48000, noBank, data, 1);
    expect([...cut]).toEqual([0.25, 0, 0.5, 0, 0.75, 0]);
    const later = await render(mix, 2.2 / 48000, 4.2 / 48000, noBank, data, 1);
    expect(later).toEqual(cut.subarray(2));
  });

  it('录音按 48 kHz 文件位置读取，导出入点不是整帧时不能用输出边界反推文件帧号', async () => {
    const s = project();
    s.externalAudio = { ...recording, sampleRate: 44100, offsetSec: 0, clipStartSec: 0 };
    const reads: number[][] = [];
    await render(prepare(s, { source: 'recording' }), 2.8 / 48000, 5.8 / 48000, noBank, (first, count) => {
      reads.push([first, count]);
      return new Float32Array(2 * count);
    }, 2);
    expect(reads).toEqual([[3, 2], [5, 1]]);
  });

  it('负偏移与裁剪按工程秒换算，只按需读取保留窗口内的录音文件帧', async () => {
    const s = project();
    s.externalAudio = { ...recording, gainDb: -20 };
    const mix = prepare(s, { source: 'recording' });
    const reads: number[][] = [];
    const actual = await render(mix, -0.25, 0.5, noBank, async (first, frames) => {
      reads.push([first, frames]);
      return Float32Array.from({ length: frames * 2 }, (_, i) => i % 2 ? -0.25 : 0.5);
    }, 6000);
    expect(reads).toEqual([[6000, 6000], [12000, 6000], [18000, 6000]]);
    expect(actual.length).toBe(72000);
    expect(peak(actual.subarray(0, 12000))).toBe(0);
    expect(actual[12000]).toBeCloseTo(0.05, 6);
    expect(actual[12001]).toBeCloseTo(-0.025, 6);
    expect(actual[47999]).toBeCloseTo(-0.025, 6);
    expect(peak(actual.subarray(48000))).toBe(0);
  });

  it('禁用谱前录音时在零秒切入，后移 100 毫秒仅使录音标记平移 4800 帧', async () => {
    const s = project();
    s.externalAudio = { ...recording, keepPreZeroAudio: false };
    const data = new Float32Array(96000);
    data[2] = data[14000 * 2 + 1] = 0.25;
    for (const offsetSec of [-0.25, -0.15]) {
      s.externalAudio.offsetSec = offsetSec;
      const samples = await render(prepare(s, { source: 'recording' }), -0.25, 0.25, noBank, data, 257);
      expect(samples.findIndex(Boolean)).toBe((offsetSec === -0.25 ? 14000 : 18800) * 2 + 1);
    }
  });

  it('峰值保护保持立体声比例和正常电平，末尾短读只在缺失处补零', async () => {
    const s = project();
    s.externalAudio = { ...recording, offsetSec: 0, clipStartSec: 0 };
    const data = new Float32Array([0.25, -0.5, 2, -1, -1, 4]);
    const pcm = await render(prepare(s, { source: 'recording' }), 0, 4 / 48000, noBank, data);
    expect([...pcm]).toEqual([0.25, -0.5, 1, -0.5, -0.25, 1, 0, 0]);
  });

  it('仅录音时也能选择曲中拍声，两个声道叠加同一拍声且只在混合后限幅', async () => {
    const s = project();
    s.externalAudio = { ...recording, offsetSec: 0, clipStartSec: 0 };
    const mix = prepare(s, { source: 'recording', songClick: true });
    const data = Float32Array.from({ length: 960 }, (_, i) => i % 2 ? 0 : 0.9);
    const out = await render(mix, 0, 0.01, noBank, data, 31);
    expect(out[0]).toBeCloseTo(0.9, 6);
    expect(out[1]).toBe(0);
    expect(peak(out)).toBe(1);
    expect(out[2]).toBe(1);
    expect(out[3]).toBeGreaterThan(0.1);
  });

  it('预备和曲中独立选择，等待拍跟随曲中设置，不需要打开合成', async () => {
    const s = project();
    s.sound.enabled = false;
    s.sound.countMode = 'off';
    s.sound.countGainDb = -20;
    s.holds = [{ beat: 1, durationSec: 1, pulses: 2 }];
    const count = prepare(s, { countClick: true });
    expect(count.plan.clicks.map(c => c.time)).toEqual([-2, -1.5, -1, -0.5]);
    const song = prepare(s, { songClick: true });
    expect(song.plan.clicks.slice(0, 4).map(c => c.time)).toEqual([0, 0.5, 1, 1.5]);
    const pre = await render(count, -2, -1.95, noBank);
    const hold = await render(song, 0.5, 0.55, noBank);
    expect(peak(hold)).toBeGreaterThan(0.2);
    expect(peak(pre) / peak(hold)).toBeCloseTo(0.1, 6);
    s.countInEnabled = false;
    expect(prepare(s, { countClick: true }).plan.clicks).toEqual([]);
  });

  it('跨入点延音、控制器与点击声逐采样延续，分块大小和选段边界不触发第二次起音', async () => {
    const s = project();
    const mix = prepare(s, { songClick: true });
    const full = await render(mix, 0, 0.25, bank);
    const cut = await render(mix, 0.013, 0.237, bank, null, 173);
    expect(peak(cut.subarray(3000))).toBeGreaterThan(0.001);
    expect(cut.length).toBe(21504);
    expect(cut.every((value, i) => value === full[i + 1248])).toBe(true);
  });

  it('进入等待时松键，跨等待选段重建已发生的控制器事件', async () => {
    const s = project();
    s.holds = [{ beat: 0.125, durationSec: 0.4 }];
    s.sound.tracks[1] = { ...trackMix(s.sound, 1), solo: true };
    const mix = prepare(s);
    const first = mix.plan.events.find(event => event.type === 'note')!;
    expect(first.end).toBeCloseTo(0.0625, 8);
    const cut = await render(mix, 0.65, 0.75, bank);
    expect(peak(cut)).toBeGreaterThan(0.001);
    mix.plan.events = [...mix.plan.events, {
      type: 'cc' as const, time: 0.2, track: first.track, channel: first.channel, controller: 7, value: 0
    }].sort((a, b) => a.time - b.time);
    expect(peak(await render(mix, 0.65, 0.75, bank))).toBeLessThan(0.0001);
  });

  it('拒绝无效边界与分块，取消后不再读取录音', async () => {
    const s = project();
    s.externalAudio = { ...recording };
    const mix = prepare(s, { source: 'recording' });
    await expect(render(mix, 1, 1, noBank)).rejects.toThrow(/范围/);
    await expect(render(mix, 0, Infinity, noBank)).rejects.toThrow(/范围/);
    await expect(render(mix, 0, 1, noBank, null, 0)).rejects.toThrow(/分块/);
    await expect(render(mix, 0, 1, noBank, null, Number.MAX_SAFE_INTEGER)).rejects.toThrow(/分块/);
    await expect(render(mix, 0, 0.01, noBank, () => new Float32Array(3))).rejects.toThrow(/双声道/);
    await expect(render(mix, 0, 0.01, noBank, () => new Float32Array([0, NaN]))).rejects.toThrow(/无效采样/);
    const controller = new AbortController();
    const stream = createOfflineMix(mix, 0, 0.1, noBank, new Float32Array(96000), 128, controller.signal);
    expect((await stream.next()).value).toHaveLength(256);
    controller.abort();
    await expect(stream.next()).rejects.toThrow(/abort/i);
  });
});
