const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');

// 左右声道反相，居中的节拍声不会干扰录音标记。录音跨过谱前和曲中停留。
function makeRecording(file) {
  const rate = 48000;
  const frames = 4 * rate;
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 4, 40);
  for (let n = 0; n < frames; n++) {
    const value = n % 24000 === 12000 ? 21000 : Math.round(1500 * Math.sin(n / 97));
    wav.writeInt16LE(value, 44 + 4 * n);
    wav.writeInt16LE(-value, 46 + 4 * n);
  }
  writeFileSync(file, wav);
  return createHash('sha256').update(wav).digest('hex');
}

function audioMarkers(file, decode) {
  const data = decode(['-i', file, '-vn', '-f', 'f32le', 'pipe:1']);
  const pcm = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  const markers = [], clicks = [];
  for (let i = 0; i < pcm.length; i += 2) {
    if (pcm[i] - pcm[i + 1] > 1) markers.push(i / 2);
    if (pcm[i] + pcm[i + 1] > .05 && i / 2 > (clicks.at(-1) ?? -4800) + 2400) clicks.push(i / 2);
  }
  return { markers, clicks, frames: pcm.length / 2 };
}

require('./desktop/exportHarness.cjs')(async ({ load, open, submit, finish, local, decode }) => {
  const filePath = local('立体声标记.wav');
  const fingerprint = makeRecording(filePath);
  const edit = (s, offsetSec) => {
    s.sound.enabled = false;
    s.sound.songMode = 'both';
    s.initialBpm = 120;
    s.keyframes = [{ id: 'a', beat: 0, rightBpm: 120 }, { id: 'b', beat: 36, leftBpm: 120 }];
    s.holds = [{ beat: 2, durationSec: .8 }];
    s.externalAudio = {
      filePath, fingerprint, fileName: '立体声标记.wav', durationSec: 4, sampleRate: 48000,
      gainDb: 0, offsetSec, clipStartSec: offsetSec, clipEndSec: offsetSec + 4,
      enabled: true, keepPreZeroAudio: true
    };
    Object.assign(s.output, { fps: 30, stripSource: 'mix', stripFormat: 'mov', movAudio: 'pcm',
      range: {kind:'time', start:-.7, end:2.6} });
    s.visual.videoMode = 'overlayStrip';
    Object.assign(s.visual.canvas, { width: 768, height: 432, compact: false, stripHeight: 240 });
  };
  async function produce(id, ext, configure) {
    await load(id, configure);
    await open();
    await submit(id + '.' + ext);
    return finish(id + '.' + ext);
  }
  let baseline;
  for (const shift of [0,.1]) {
    const { file, streams: [video, audio] } = await produce('标记-' + shift, 'mov', s => edit(s, -.5 + shift));
    assert.equal(video.nb_read_frames, '99');
    assert.equal(video.codec_name, 'prores');
    assert.equal(audio.codec_name, 'pcm_s24le');
    const result = audioMarkers(file, decode);
    assert.equal(result.frames, 158400);
    assert.deepEqual(result.markers, Array.from({ length: 6 }, (_, i) => i * 24000 + 21600 + shift * 48000));
    assert(result.clicks.some(n => Math.abs(n - 120000) < 4), '恢复首拍未落在选段 2.5 秒处');
    if (!shift) {
      baseline = result;
      const above = decode(['-i', file, '-vf', 'alphaextract,crop=768:192:0:0', '-frames:v', '1',
        '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1']);
      assert.equal(above.length, 768 * 192);
      assert(above.every(alpha => alpha < 3), '贴底谱条顶端残留画面');
      const frames = decode(['-i', file, '-vf', 'select=between(n\\,52\\,73),crop=768:240:0:192',
        '-fps_mode', 'passthrough', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1']);
      const bytes = 768 * 240 * 4;
      assert.equal(frames.length, 22 * bytes);
      for (let i = 1; i < 22; i++) assert(frames.subarray(0, bytes).equals(frames.subarray(i * bytes, (i+1) * bytes)));
      for (const color of ['white','black']) {
        decode(['-f','lavfi','-i','color=' + color + ':s=768x432:r=30','-i',file,
          '-filter_complex','[0:v][1:v]overlay=shortest=1','-frames:v','1',local(color + '.png')]);
      }
    } else assert.deepEqual(result.clicks, baseline.clicks);
  }
  const wav = await produce('独立混音', 'wav', s => { edit(s, -.5); s.output.kind = 'wav'; });
  assert.deepEqual(audioMarkers(wav.file, decode), baseline);
  console.log('录音前奏、停留画面、恢复首拍、4800 帧偏移和独立 WAV 对齐通过');

  // 使用工程自带的短示例，重复段和跳段的第一小节由展开顺序决定。
  async function excerpt(name, order) {
    const item = await produce(name, 'wav', s => {
      s.playOrder = order;
      s.measures = order.map((original, i) => ({ ...s.measures[original], measureIndex: i, startBeat: i * 4 }));
      s.initialBpm = 120;
      s.keyframes = [{ id: 'start', beat: 0, rightBpm: 120 }, { id: 'end', beat: order.length * 4, leftBpm: 120 }];
      Object.assign(s.output, { kind: 'wav', wavSource: 'synth', songClick: false,
        range: { kind: 'bars', from: 1, to: 1 } });
    });
    const pcm = decode(['-i', item.file, '-f', 's16le', 'pipe:1']);
    assert.equal(pcm.length, 2 * 48000 * 4);
    assert(pcm.some(b => b > 0), '合成片段意外无声');
    return pcm;
  }
  const start = await excerpt('首段', [0, 1, 2]);
  const repeat = await excerpt('重复', [0, 0, 1]);
  const skip = await excerpt('跳段', [2, 1, 0]);
  assert(start.equals(repeat) && !start.equals(skip), '重排没有按原小节合成');
  console.log('合成首小节、重复和跳段通过');

  const webm = await produce('紧凑透明', 'webm', s => {
    edit(s, -.5);
    s.output.stripFormat = 'webm';
    s.visual.canvas.compact = true;
    s.output.range.end = .2;
  });
  assert.equal(webm.streams[0].height, 240);
  assert.equal(webm.streams[1].codec_name, 'opus');
  for (const [id, codec] of [['mov', 'prores'], ['mov-png', 'png']]) {
    const mov = await produce('透明和压缩音轨-' + codec, 'mov', s => {
      edit(s, -.5);
      s.output.stripFormat = id;
      s.output.movAudio = 'aac';
      s.output.range.end = -.2;
    });
    assert.equal(mov.streams[0].codec_name, codec);
    assert.equal(mov.streams[1].codec_name, 'aac');
  }
  for (const [width, height] of [[3840,2160],[1080,1920]]) {
    const video = await produce('分辨率-' + width, 'mp4', s => {
      Object.assign(s.visual.canvas, { width, height });
      s.output.range = { kind: 'time', start: .5, end: .7 };
      s.output.fullSource = 'silent';
    });
    assert.equal(video.streams.length, 1);
    assert.equal(video.streams[0].nb_read_frames, '12');
    assert.deepEqual([video.streams[0].width, video.streams[0].height], [width, height]);
  }
  console.log('紧凑透明与可选 Opus / AAC、竖屏、4K、无声输出通过');
});
