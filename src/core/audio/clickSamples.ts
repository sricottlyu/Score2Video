// 工程节拍器和独立校准共用的强、弱拍波形。生成时不依赖音频设备或音源库。
export function clickSamples(rate: number, strong: boolean) {
  const data = new Float32Array(Math.round(rate * 0.035));
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const angle = 2 * Math.PI * (strong ? 1650 : 1100) * t;
    data[i] = (strong ? 0.32 : 0.2) * Math.exp(-t * 175) * (Math.sin(angle) + 0.25 * Math.sin(2.5 * angle));
  }
  return data;
}
