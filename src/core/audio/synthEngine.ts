import { SoundBankLoader, SpessaSynthProcessor, type BasicPreset, type MIDIController } from 'spessasynth_core';
import { frameCount } from '../video/frameCount';
import type { Click, PerformanceEvent } from './performancePlan';
import type { VoiceRoute } from './voiceRoutes';
import { clickSamples } from './clickSamples';
import { soundFontBank } from './mixSettings';

export interface SynthPlan {
  events: PerformanceEvent[];
  clicks: Click[];
  routes: VoiceRoute[];
  end: number;
  countGain: number;
  songGain: number;
}

interface Part {
  synth: SpessaSynthProcessor;
  index: number;
  route: VoiceRoute;
  presets: Map<number, BasicPreset>;
  bank: number;
  program: number;
}

// 合成器按音色编号缓存采样。不同文件可能有相同编号，必须各用独立缓存。
// 同一文件的各轨共享解码后的采样，仅分开通道状态（增益、音量、推弦等）。
class Bank {
  readonly synth: SpessaSynthProcessor;
  readonly presets = new Map<number, BasicPreset>();
  channels = 0;

  constructor(rate: number, bytes: ArrayBuffer) {
    const bank = SoundBankLoader.fromArrayBuffer(bytes);
    for (const p of bank.presets) {
      const number = soundFontBank(p.bankMSB, p.bankLSB, p.isGMGSDrum);
      this.presets.set(number * 128 + p.program, p);
    }
    this.synth = new SpessaSynthProcessor(rate, {
      effectsEnabled: false, eventsEnabled: false, decodedSampleBudget: 96 * 1024 * 1024
    });
  }

  assign(route: VoiceRoute): Part {
    const index = this.channels++;
    const { synth, presets } = this;
    if (!synth.midiChannels[index]) synth.createMIDIChannel();
    const part = { synth, index, presets, route, bank: route.bank, program: route.program };
    synth.midiChannels[index].setSystemParameter('gain', route.gain);
    selectPreset(part);
    return part;
  }
}

function selectPreset(part: Part) {
  const channel = part.synth.midiChannels[part.index];
  channel.setDrums((part.bank & 128) !== 0);
  // 按真实目录精确选取。缺失音色保持无声，不启用合成库自带的近似音色回退。
  channel.preset = part.presets.get(part.bank * 128 + part.program);
}

function dispatch(part: Part, event: PerformanceEvent) {
  const { synth, index } = part;
  switch (event.type) {
    case 'note': synth.noteOn(index, event.key, event.velocity); break;
    case 'off': synth.noteOff(index, event.key); break;
    case 'bend': synth.pitchWheel(index, event.value, event.key); break;
    case 'program':
      if (!part.route.manual) {
        part.program = event.program;
        selectPreset(part);
      }
      break;
    case 'cc':
      if (event.controller === 0 || event.controller === 32) {
        if (!part.route.manual && part.route.bank !== 128) {
          part.bank = event.controller === 0
            ? soundFontBank(event.value, part.bank >> 8)
            : soundFontBank(part.bank & 127, event.value);
          selectPreset(part);
        }
      } else {
        synth.controllerChange(index, event.controller as MIDIController, event.value);
      }
      break;
  }
}

// 与浏览器设备无关，每次只渲染一个实时音频块，也可供后续离线导出复用。
export class SynthEngine {
  private readonly banks = new Map<string, Bank>();
  private readonly parts = new Map<number, Map<number, Part>>();
  private readonly accent: Float32Array;
  private readonly weak: Float32Array;
  private plan: SynthPlan | null = null;
  private cursor = 0;
  private nextClick = 0;

  constructor(private readonly rate: number, private readonly onMissingPreset?: (time: number, message: string) => void) {
    this.accent = clickSamples(rate, true);
    this.weak = clickSamples(rate, false);
  }

  async load(id: string, bytes: ArrayBuffer) {
    if (this.banks.has(id)) return;
    const bank = new Bank(this.rate, bytes);
    await bank.synth.ready;
    this.banks.set(id, bank);
  }

  stop() {
    this.plan = null;
    this.parts.clear();
    for (const bank of this.banks.values()) {
      bank.synth.stopAll(true);
      bank.synth.reset();
      bank.channels = 0;
    }
  }

  // 离线任务结束或中途取消后，不再保留采样缓存供下一次播放。
  close() {
    this.plan = null;
    this.parts.clear();
    for (const bank of this.banks.values()) bank.synth.destroy();
    this.banks.clear();
  }

  play(plan: SynthPlan) {
    this.stop();
    this.cursor = this.nextClick = 0;
    this.plan = plan;
    const routes = new Map(plan.routes.map(route => [route.track, route]));
    for (const [id, bank] of this.banks) {
      if (!plan.routes.some(route => route.font.id === id)) {
        bank.synth.destroy();
        this.banks.delete(id);
      }
    }
    for (const e of plan.events) {
      const route = routes.get(e.track);
      const bank = route && this.banks.get(route.font.id);
      if (!route || !bank) continue;
      let channels = this.parts.get(e.track);
      if (!channels) this.parts.set(e.track, channels = new Map());
      if (!channels.has(e.channel)) channels.set(e.channel, bank.assign(route));
    }
  }

  mix(gains: number[], countGain: number, songGain: number) {
    if (!this.plan) return;
    this.plan.countGain = countGain;
    this.plan.songGain = songGain;
    for (const [track, channels] of this.parts) {
      for (const part of channels.values()) {
        part.synth.midiChannels[part.index].setSystemParameter('gain', gains[track] ?? 0);
      }
    }
  }

  render(time: number, left: Float32Array, right: Float32Array) {
    const plan = this.plan;
    if (!plan) return;
    const length = Math.min(left.length, frameCount(plan.end - time, this.rate));
    if (length <= 0) return;

    let offset = 0;
    while (this.cursor < plan.events.length) {
      const event = plan.events[this.cursor];
      const frame = frameCount(event.time - time, this.rate);
      if (frame >= length) break;
      this.cursor++;
      const part = this.parts.get(event.track)?.get(event.channel);
      if (!part) continue;
      // 跳转时按原顺序还原音色与控制器，只重新触发跨过目标时刻的音符。
      if (frame < 0 && (event.type === 'off' || (event.type === 'note' && event.end <= time))) continue;
      if (frame > offset) {
        this.renderBanks(left, right, offset, frame - offset);
        offset = frame;
      }
      // 有些谱在首音前会切换音色，实际触键时才知道需要哪个预设。
      if (event.type === 'note' && event.velocity && !part.synth.midiChannels[part.index].preset) {
        this.onMissingPreset?.(event.time, `第 ${event.track + 1} 轨的音源「${part.route.font.name}」缺少音色 ` +
          `${part.bank}/${part.program}，请重新绑定音色。`);
        continue;
      }
      dispatch(part, event);
    }
    this.renderBanks(left, right, offset, length - offset);

    // 等待拍间隔可能比拍声短。同一块内所有起音都要叠加，下一块从尚未结束的第一拍续算。
    for (let index = this.nextClick; index < plan.clicks.length; index++) {
      const click = plan.clicks[index];
      const frame = frameCount(click.time - time, this.rate);
      if (frame >= length) break;
      const data = click.strong ? this.accent : this.weak;
      const gain = click.countIn ? plan.countGain : plan.songGain;
      for (let i = Math.max(0, frame); i < Math.min(length, frame + data.length); i++) {
        const value = gain * data[i - frame];
        left[i] += value;
        right[i] += value;
      }
      if (frame + data.length <= length) this.nextClick = index + 1;
    }
  }

  private renderBanks(left: Float32Array, right: Float32Array, offset: number, count: number) {
    for (const bank of this.banks.values()) bank.synth.process(left, right, offset, count);
  }
}
