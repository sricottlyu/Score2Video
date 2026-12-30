const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

// 同时生成独立的预期秒表，计算只用拍数和给定的每分钟拍数。
function clockFixture(s, bars, fps) {
  const order = Array.from({ length: bars }, (_, i) => [2, 1, 0, 3, 4, 5, 6, 7, 8][i % 9]);
  const changes = new Map([[0, 180], [Math.floor(bars / 3), 156], [Math.floor(2 * bars / 3), 200]]);
  const marks = [];
  let time = 0, beat = 0, bpm = 180;
  const pulse = (count, index) => {
    marks.push({ time, count, index });
    time += 60 / bpm;
  };
  s.countInEnabled = true;
  s.countInBars = 1;
  for (let i = 0; i < 4; i++) pulse(4, i);
  s.holds = [];
  s.keyframes = [];
  s.initialBpm = bpm;
  s.playOrder = order;
  const original = s.measures;
  s.measures = order.map((from, i) => {
    if (changes.has(i)) {
      const next = changes.get(i);
      s.keyframes.push({ id: 's' + i, beat, ...(i ? { leftBpm: bpm } : {}), rightBpm: next });
      bpm = next;
    }
    if (i === Math.floor(bars / 2)) {
      s.holds.push({ beat, durationSec: .75 });
      time += .75;
    }
    const numerator = i > 1 && i < 4 ? 3 : 4;
    const measure = { ...original[from], measureIndex: i, startBeat: beat, numerator, durationBeats: numerator };
    for (let j = 0; j < numerator; j++) pulse(numerator, j);
    beat += numerator;
    return measure;
  });
  s.keyframes.push({ id: 'last', beat, leftBpm: bpm });
  Object.assign(s.sound, { enabled: false, songMode: 'both', countMode: 'both' });
  Object.assign(s.visual.canvas, { width: 640, height: 360, meterSize: 200 });
  Object.assign(s.output, { fps, fullSource: 'mix', countClick: true, songClick: true });
  return { marks, frames: Math.ceil(time * fps - 1e-6), fps };
}

function timestamps(file, stream) {
  const args = ['-v', 'error', '-select_streams', stream, '-show_frames',
    '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json'];
  if (stream === 'a') args.push('-read_intervals', '%+#12');
  return JSON.parse(execFileSync(process.env.S2V_FFPROBE || 'ffprobe', [...args, file],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true })).frames.map(f => Number(f.best_effort_timestamp_time));
}

function verifyMarkers(file, decode, { marks, frames, fps }) {
  const pts = timestamps(file, 'v');
  const firstAudio = timestamps(file, 'a')[0];
  assert.equal(pts.length, frames);
  assert(Number.isFinite(firstAudio));
  // 强拍为橙、弱拍为蓝。只取拍灯圆心附近，按成片显示时间戳记录首次变色的帧。
  const band = decode(['-i', file, '-vf', 'crop=96:4:284:14', '-fps_mode', 'passthrough',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  assert.equal(band.length, 96 * 4 * 3 * frames);
  const lights = [];
  let last = 0;
  for (let frame = 0; frame < frames; frame++) {
    let total = 0, weight = 0;
    for (let x = 0; x < 96; x++) {
      const i = ((4 * frame + 2) * 96 + x) * 3;
      const r = band[i], g = band[i + 1], b = band[i + 2];
      if ((r > 175 && r - b > 80 && g > 85) || (b > 190 && b - r > 80 && g - r > 40)) {
        total += 284 + x + .5;
        weight++;
      }
    }
    const pos = weight >= 6 ? total / weight : 0;
    if (pos && Math.abs(last - pos) > 4) lights.push({ time: pts[frame], pos });
    last = pos;
  }

  const bytes = decode(['-i', file, '-vn', '-ac', '1', '-f', 'f32le', 'pipe:1']);
  const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const clicks = [];
  let previous = -48000;
  for (let i = 0; i < pcm.length; i++) {
    if (Math.abs(pcm[i]) < .045 || i - previous < 4800) continue;
    previous = i;
    clicks.push(firstAudio + i / 48000);
  }
  assert.equal(lights.length, marks.length, '亮灯次数不符');
  assert.equal(clicks.length, marks.length, '实际拍声次数不符');
  const offsets = marks.map(({ time, count, index }, i) => {
    const expected = 320 + (36 - 12 * count + 24 * index) * 2 / 3;
    assert(Math.abs(lights[i].pos - expected) < 2, '拍灯位置错误 ' + JSON.stringify({ i, expected, actual: lights[i] }));
    assert(Math.abs(clicks[i] - firstAudio - time) < .002, '解码后拍声时刻错误 ' + i);
    const delta = lights[i].time - clicks[i];
    assert(Math.abs(delta) <= 1 / fps + .000001, '音画偏差大于一帧 ' + JSON.stringify({ i, delta, time, pts: lights[i].time, click: clicks[i] }));
    return delta;
  });
  const peak = Math.max(...offsets.map(Math.abs));
  console.log(marks.length, '个标记 · 最大偏差', (peak * 1000).toFixed(3), 'ms，首尾',
    [offsets[0], offsets.at(-1)].map(n => (n * 1000).toFixed(3)), 'ms');
  return { lights, clicks };
}
module.exports = { clockFixture, verifyMarkers };
