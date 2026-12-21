// 输入是 8 kHz 单声道。10 ms 一帧；只保留起音和十二音级，不保留整首频谱。
export const SAMPLE_RATE = 8000;
export const FPS = 100;
const HOP = SAMPLE_RATE / FPS;
const N = 1024;

export interface Features {
  attack: Float32Array;
  pitch: Float32Array;
  energy: Float32Array;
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
    for (let i = 6; i < N / 2; i++) {
      const magnitude = Math.sqrt(real[i] ** 2 + imag[i] ** 2);
      const log = Math.log1p(5 * magnitude);
      attack[t] += Math.max(0, log - prior[i]);
      prior[i] = log;
      if (i < 9 || i > 170) continue;
      const note = Math.floor(notes[i]), fraction = notes[i] - note;
      pitch[t * 12 + note % 12] += magnitude * (1 - fraction);
      pitch[t * 12 + (note + 1) % 12] += magnitude * fraction;
    }
    let norm = 1e-8;
    for (let i = 0; i < 12; i++) norm += pitch[t * 12 + i] ** 2;
    for (let i = 0; i < 12; i++) pitch[t * 12 + i] /= Math.sqrt(norm);
  }
  if (peak < 1e-8) throw new Error('录音中没有可用于对轨的声音。');
  const sampled: number[] = [];
  for (let i = 0; i < frames; i++) {
    energy[i] /= peak;
    if (energy[i] > .0001) sampled.push(attack[i]);
  }
  sampled.sort((a, b) => a - b);
  const level = sampled[Math.floor(sampled.length * .96)];
  if (!level || level < .001) throw new Error('录音中缺少清晰的起音，请选择有节奏的片段。');
  for (let i = 0; i < frames; i++) attack[i] = Math.min(1.5, attack[i] / level);
  return { attack, pitch, energy };
}
