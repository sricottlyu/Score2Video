const assert = require('node:assert/strict');
const { readFileSync, writeFileSync, readdirSync } = require('node:fs');
const fs = require('node:fs/promises');
const { dialog } = require('electron');

require('./desktop/exportHarness.cjs')(async ({
  click, win, run, pause, wait, value, set, open, submit, finish, save, load, local, dir, decode, closeAnswer
}) => {
  const heading = '.export-summary';
  const text = selector => run('document.querySelector(' + JSON.stringify(selector) + ').innerText');
  const field = name => run('document.querySelector(".export-dialog [name=' + name + ']")?.value ?? null');
  const head = () => text('.timeline-timecode strong');
  const time = await head();
  await open();
  assert.match(await text(heading), /1920 × 1080 · 60 fps/);
  await click('.export-range .segmented-control button:nth-child(2)');
  await set('start', -.2);
  await set('end', .8);
  await set('width', 960);
  await set('height', 540);
  await set('fps', 30);
  await set('songClick', 'on');
  await value('.export-player input', .35);
  await click('.export-play');
  await wait('document.querySelector(".export-player input").valueAsNumber > .37');
  assert.equal(await head(), time);
  await submit(null);
  await wait('document.querySelector(".export-submit:enabled")');
  assert.equal(await head(), time);
  await submit('预览与合成.mp4');
  await click('.inspector-header nav button:nth-child(2)');
  await click('.inspector-panel .segmented-control button:nth-child(2)');
  await wait("!!document.querySelector('.score-stage--checkerboard')");
  const full = await finish('预览与合成.mp4');
  const [video, sound] = full.streams;
  assert.deepEqual([video.codec_name, video.width, video.height, video.nb_read_frames], ['h264', 960, 540, '30']);
  assert.equal(sound.codec_name, 'aac');
  assert.equal(sound.sample_rate, '48000');
  const pcm = decode(['-i', full.file, '-vn', '-f', 'f32le', 'pipe:1']);
  assert(new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4).some(value => Math.abs(value) > .04));
  decode(['-i', full.file, '-ss', '0.4', '-frames:v', '1', local('预览与合成.png')]);
  console.log('Ctrl+E、独立试听、取消选址、后台继续编辑与冻结画面通过');
  await open();
  assert.equal(await field('source'), 'silent');
  assert.equal(await field('format'), 'webm');
  assert.equal(await field('quality'), 'high');
  assert.match(await text(heading), /WebM · VP9 Alpha/);
  await set('heightMode', 'fixed');
  await set('stripHeight', 120);
  await wait('document.querySelector(".export-dialog .video-fit-note")');
  await set('format', 'mov-png');
  assert.equal(await field('quality'), null);
  assert.equal(await field('movAudio'), null);
  await set('source', 'mix');
  assert.equal(await field('movAudio'), 'pcm');
  await set('movAudio', 'aac');
  await set('format', 'mov');
  assert.equal(await field('movAudio'), 'aac');
  assert.match(await text(heading), /MOV · ProRes 4444/);
  await set('format', 'webm');
  assert.equal(await field('movAudio'), null);
  assert.match(await text(heading), /Opus/);
  await set('format', 'mov-png');
  await set('source', 'silent');
  await click('.export-range .segmented-control button:nth-child(3)');
  await set('from', 2);
  await set('to', 3);
  await click('[aria-label="关闭导出"]');
  const persisted = await save();
  assert.deepEqual(persisted.snapshot.output.range, {kind:'bars', from:2, to:3});
  assert.equal(persisted.snapshot.output.stripFormat, 'mov-png');
  assert.equal(persisted.snapshot.visual.canvas.stripHeight, 120);
  await load('重开', s => Object.assign(s, persisted.snapshot));
  await open();
  assert.equal(await field('format'), 'mov-png');
  assert.match(await text(heading), /MOV · PNG/);
  assert.equal(await field('from'), '2');
  const pngFile = '无损透明谱条.mov';
  await submit(pngFile);
  const png = await finish(pngFile);
  assert.equal(png.streams.length, 1);
  assert.deepEqual([png.streams[0].codec_name, png.streams[0].pix_fmt, png.streams[0].height], ['png', 'rgba', 120]);
  console.log('默认 WebM、两种透明 MOV 的音频选项、PNG 工程重开与无声成片通过');
  await load('高亮层次', s => {
    s.visual.highlightColor = '#ff0000ff';
    s.visual.showMeasureHighlight = true;
    s.visual.showPinnedTrackBadges = false;
  });
  await open();
  await wait('document.querySelector(".export-dialog .measure-underlay")?.getBoundingClientRect().width > 20');
  await run('document.fonts.ready.then(() => true)');
  const area = await run(`(() => {
    const r = document.querySelector('.export-dialog .measure-underlay').getBoundingClientRect();
    return { x: Math.ceil(r.x) + 2, y: Math.ceil(r.y) + 2, width: Math.floor(r.width) - 4, height: Math.floor(r.height) - 4 };
  })()`);
  const bitmap = (await win.webContents.capturePage(area)).toBitmap();
  let red = 0, ink = 0;
  for (let i = 0; i < bitmap.length; i += 4) {
    if (bitmap[i + 2] > 235 && bitmap[i + 1] < 25 && bitmap[i] < 25) red++;
    if (Math.max(bitmap[i], bitmap[i + 1], bitmap[i + 2]) < 100) ink++;
  }
  assert(red > 100 && ink > 30, '预览的纯色高亮盖住了谱面 ' + JSON.stringify({ red, ink }));
  await click('[aria-label="关闭导出"]');
  console.log('导出预览的全不透明高亮保留谱面通过');
  await load('关闭声源', s => { s.sound.enabled = false; s.output.fullSource = 'synth'; });
  await open();
  assert.match(await text(heading), /开启合成/);
  assert(await run('document.querySelector(".export-submit").disabled'));
  await set('source', 'recording');
  assert.match(await text(heading), /录音/);
  await set('source', 'silent');
  assert(!await run('document.querySelector(".export-submit").disabled'));
  await click('[aria-label="关闭导出"]');
  console.log('多轨自动缩小提示、小节选段、保存重开和严格声源开关通过');

  // 1.2 秒的 1080p60 透明 MOV 预估约 100 MiB，仅模拟空间查询，不填满实际磁盘。
  await load('空间警告', s => {
    s.visual.videoMode = 'overlayStrip';
    s.output.stripFormat = 'mov';
    s.output.range = { kind: 'time', start: 0, end: 1.2 };
  });
  await open();
  const target = '选定后改写.mov';
  writeFileSync(local(target), '旧文件');
  const statfs = fs.statfs;
  const originalMessageBox = dialog.showMessageBox;
  fs.statfs = async path => path === dir ? { bavail: 70, bsize: 1024 * 1024 } : statfs(path);
  dialog.showMessageBox = async (parent, opts) => {
    if (!opts.message.includes('磁盘可用空间')) return originalMessageBox(parent, opts);
    writeFileSync(local(target), '其他程序的新版本');
    return { response: 1 };
  };
  try {
    await submit(target);
    await finish(target, 'failed');
    assert.match(await text('.export-job'), /目标文件已变化/);
    assert.equal(readFileSync(local(target), 'utf8'), '其他程序的新版本');
  } finally {
    fs.statfs = statfs;
    dialog.showMessageBox = originalMessageBox;
  }
  console.log('磁盘空间警告期间修改目标，放弃导出并保留新版本通过');

  await load('取消', s => { s.output.fullSource = 'silent'; });
  await open();
  const name = '不可覆盖.mp4';
  writeFileSync(local(name), '保留');
  await submit(name);
  await wait('document.querySelector(".export-job").innerText.includes("绘制视频")');
  win.close();
  await pause(160);
  assert(!win.isDestroyed());
  await click('.export-job button');
  await finish(name, 'canceled');
  assert.equal(readFileSync(local(name), 'utf8'), '保留');
  console.log('关闭时继续、取消任务、目标保护及清理通过');

  closeAnswer(1);
  await open();
  await set('fps', 30);
  await submit(name);
  await wait('document.title.startsWith("*") && document.querySelector(".export-job").innerText.includes("绘制视频")');
  // 挂起未保存工程询问。此刻导出应已停止，不能靠用户尽快回答来保护原件。
  const asked = Promise.withResolvers();
  const answer = Promise.withResolvers();
  dialog.showMessageBox = async (parent, opts) => {
    if (opts.title !== '工程尚未保存') return originalMessageBox(parent, opts);
    asked.resolve(readdirSync(dir).some(file => file.startsWith('.score2video-')));
    return answer.promise;
  };
  win.close();
  const stillRendering = await asked.promise;
  if (stillRendering) await click('.export-job button');
  await finish(name, 'canceled');
  assert.equal(stillRendering, false, '询问工程保存时，导出仍在进行');
  assert.equal(readFileSync(local(name), 'utf8'), '保留');
  win.close();
  await open();
  await click('.export-submit');
  await wait('document.querySelector(".export-submit:enabled")');
  assert.match(await text(heading), /关闭/);
  await click('[aria-label="关闭导出"]');
  const replied = new Promise(resolve => win.webContents.ipc.once('score2video:close-response', resolve));
  answer.resolve({ response: 2 });
  await replied;
  dialog.showMessageBox = originalMessageBox;
  assert(!win.isDestroyed());
  assert(await run('document.title.startsWith("*")'));
  console.log('清理完成后才询问保存，等待期间禁止新导出，取消关闭后保留未保存工程通过');

  await open();
  await submit(name);
  await wait('document.querySelector(".export-job").innerText.includes("绘制视频")');
  await new Promise(resolve => { win.once('closed', resolve); win.close(); });
  assert.equal(readFileSync(local(name), 'utf8'), '保留');
  console.log('关闭时取消任务并保留已有文件通过');
});
