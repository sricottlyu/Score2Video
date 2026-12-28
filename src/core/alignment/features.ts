// 输入是 8 kHz 单声道。10 ms 一帧；只保留起音和十二音级，不保留整首频谱。
export const SAMPLE_RATE = 8000;
export const FPS = 100;
export const CLEAR_ATTACK = .65; // 相对邻近起音上沿的强度。
export const POWER_FLOOR = 1e-6; // 相对整段峰值低 60 dB 的短窗视为静音。
const HOP = SAMPLE_RATE / FPS;
const N = 1024;

export interface Features {
  attack: Float32Array;
  pitch: Float32Array;
  energy: Float32Array;
}

// 半秒一块，取邻近七块各自起音上沿的中位数。强奏进入或离开时，
// 单个重击不会把前后几小节的轻音一起压低。平稳底噪没有足够的局部对比度。
function normalizeAttacks(attack: Float32Array, energy: Float32Array, peak: number) {
  const block = FPS / 2;
  const high: number[] = [], floor: number[] = [];
  for (let i = 0; i < attack.length; i += block) {
    const a = attack.slice(i, i + block).sort();
    high.push(a[Math.floor(a.length * .96)]);
    floor.push(a[Math.floor(a.length / 2)]);
  }
  function median(values: number[], i: number) {
    const near = values.slice(Math.max(0, i - 3), i + 4).sort((a, b) => a - b);
    return near[Math.floor(near.length / 2)];
  }
  let audible = false;
  for (let i = 0; i < high.length; i++) {
    const noise = median(floor, i);
    const baseline = .75 * noise;
    // 稀疏段的邻块可能全是静音，仍用本块的上沿限制放大倍数。
    const level = Math.max(median(high, i), high[i] / 1.5, 2 * noise, .001);
    const end = Math.min(attack.length, (i + 1) * block);
    const active = energy.subarray(Math.max(0, i * block - 6), end + 6).some(e => e > peak * POWER_FLOOR);
    for (let t = i * block; t < end; t++) {
      const v = active ? (attack[t] - baseline) / (level - baseline) : 0;
      attack[t] = Math.max(0, Math.min(1.5, v));
      if (v >= CLEAR_ATTACK) audible = true;
    }
  }
  if (!audible) throw new Error('录音中缺少清晰的起音，请选择有节奏的片段。');
}

export function analyzeSound(audio: Float32Array, progress: (fraction: number) => void): Features {
  const frames = Math.ceil(audio.length / HOP);
  const attack = new Float32Array(frames);
  const pitch = new Float32Array(frames * 12);
  const energy = new Float32Array(frames);
  const real = new Float32Array(N), imag = new Float32Array(N);
  const cos = new Float32Array(N), sin = new Float32Array(N), reverse = new Uint16Array(N);
  const notes = new Float32Array(N / 2);
  const prev = [new Float32Array(N / 2), new Float32Array(N / 2)];
  for (let i = 0; i < N; i++) {
    cos[i] = Math.cos(2 * Math.PI * i / N);
    sin[i] = -Math.sin(2 * Math.PI * i / N);
    reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) << 9);
    if (i >= 8 && i < N / 2) notes[i] = 69 + 12 * Math.log2(i * SAMPLE_RATE / N / 440);
  }
  let peak = 0;
  for (let t = 0; t < frames; t++) {
    if (!(t % 512)) progress(t / frames);
    imag.fill(0);
    for (let i = 0; i < N; i++) {
      const v = audio[t * HOP + i - N / 2] || 0;
      real[reverse[i]] = v * (.5 - .5 * cos[i]);
      if (i >= N / 2 && i < N / 2 + HOP) energy[t] += v * v;
    }
    peak = Math.max(energy[t], peak);
    for (let d = 1; d < N; d *= 2) {
      for (let u = 0; u < N; u += 2 * d) {
        for (let v = 0; v < d; v++) {
          const k = u + v, j = k + d, h = v * N / (2 * d);
          const x = cos[h] * real[j] - sin[h] * imag[j];
          const y = cos[h] * imag[j] + sin[h] * real[j];
          real[j] = real[k] - x;
          imag[j] = imag[k] - y;
          real[k] += x;
          imag[k] += y;
        }
      }
    }
    const prior = prev[t % 2];
    let mass = 0, rise = 0;
    for (let i = 6; i < N / 2; i++) {
      const magnitude = Math.sqrt(real[i] ** 2 + imag[i] ** 2);
      const log = Math.log1p(5 * magnitude);
      mass += log;
      rise += Math.max(0, log - prior[i]);
      prior[i] = log;
      if (i < 9 || i > 170) continue;
      const note = Math.floor(notes[i]), fraction = notes[i] - note;
      pitch[t * 12 + note % 12] += magnitude * (1 - fraction);
      pitch[t * 12 + (note + 1) % 12] += magnitude * fraction;
    }
    // 稳定长音也有浮点误差和频谱泄漏。剔除相对当前频谱不足 1% 的变化，再作局部缩放。
    attack[t] = rise >= mass * .01 ? rise : 0;
    let norm = 1e-8;
    for (let i = 0; i < 12; i++) norm += pitch[t * 12 + i] ** 2;
    for (let i = 0; i < 12; i++) pitch[t * 12 + i] /= Math.sqrt(norm);
  }
  if (peak < 1e-8) throw new Error('录音中没有可用于对轨的声音。');
  normalizeAttacks(attack, energy, peak);
  for (let i = 0; i < frames; i++) energy[i] /= peak;
  return { attack, pitch, energy };
}
