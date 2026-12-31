import { frameCount } from '../video/frameCount';
import type { Click } from './performancePlan';

export interface ClickGains { countGain: number; songGain: number }

const clickLength = (rate: number) => Math.round(rate * .035);
// 正弦波从零值起步。只包含第 0 个采样的选段仍是静音。
const firstSample = 1;

// 拍点相对本次入点的帧号可以为负。试听和离线混音都从同一拍的对应位置续播。
export function clickWindow(click: Click, gains: ClickGains, start: number, rate: number) {
  const offset = frameCount(click.time - start, rate);
  return {
    offset, first: offset + firstSample, end: offset + clickLength(rate),
    gain: click.countIn ? gains.countGain : gains.songGain
  };
}

export function hasAudibleClick(clicks: Click[], gains: ClickGains, start: number, end: number, rate: number) {
  const frames = frameCount(end - start, rate);
  return clicks.some(click => {
    const w = clickWindow(click, gains, start, rate);
    return w.gain > 0 && Math.max(0, w.first) < Math.min(frames, w.end);
  });
}

// 工程节拍器和独立校准共用的强、弱拍波形。生成时不依赖音频设备或音源库。
export function clickSamples(rate: number, strong: boolean) {
  const data = new Float32Array(clickLength(rate));
  for (let i = firstSample; i < data.length; i++) {
    const t = i / rate;
    const angle = 2 * Math.PI * (strong ? 1650 : 1100) * t;
    data[i] = (strong ? 0.32 : 0.2) * Math.exp(-t * 175) * (Math.sin(angle) + 0.25 * Math.sin(2.5 * angle));
  }
  return data;
}
