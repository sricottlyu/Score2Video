const assert = require('node:assert/strict');

// 使用真实合成和录音输出，只观察每次进后台的节拍表，不替换任何音频数据。
module.exports = async function reviewMetronome({ click, wait, run, enter, capture, analyze, open, win }) {
  const toggle = '[aria-label="试听节拍器"]';
  const level = '[aria-label="试听节拍器音量"]';
  const pause = '.wave-actions button:nth-of-type(3)';
  const active = () => run(`document.querySelector('${toggle}').ariaChecked === 'true'`);
  const press = keyCode => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  };
  assert(!await active(), '进入窗口默认关闭，不照搬工程的节拍器开关');
  await run(`{
    window.middleFixture = true;
    window.beatPlans = [];
    window.sourceStarts = 0;
    window.sendBeforeMeter = Worker.prototype.postMessage;
    window.startBeforeMeter = AudioBufferSourceNode.prototype.start;
    Worker.prototype.postMessage = function(message, ...rest) {
      if (message?.type === 'play' && message.plan?.clicks) {
        const { clicks, routes, songGain } = message.plan;
        beatPlans.push({ gain: songGain, routes: routes.length, beats: clicks.map(x => x.time) });
      }
      return sendBeforeMeter.call(this, message, ...rest);
    };
    AudioBufferSourceNode.prototype.start = function(...args) {
      // 分析器的离线重采样也会启动音源，只统计送到播放设备的录音。
      if (this.context instanceof AudioContext) window.sourceStarts++;
      return startBeforeMeter.apply(this, args);
    };
  } void 0;`);
  await click(toggle);
  await click(analyze);
  await wait('!window.middleFixture && document.querySelector(".alignment-sheet[aria-busy=false] svg")');
  assert(await active(), '分析后保留本次选择');
  await click('[aria-label="节拍器音量"]');
  await wait('document.querySelector(".click-volume:popover-open")');
  await enter(level, -3);
  await wait('document.querySelector(".click-volume strong").textContent === "-3.0 dB"');
  assert(await run(`(() => {
    const box = document.querySelector('.click-volume').getBoundingClientRect();
    const button = document.querySelector('.review-metronome').getBoundingClientRect();
    return Math.abs(box.right - button.right) < 5 && box.top >= button.bottom && box.top <= button.bottom + 10;
  })()`), '音量面板应停在工具栏下方，不遮挡开关');
  await capture('alignment-metronome-volume');
  press('Escape');
  await wait('!document.querySelector(".click-volume:popover-open") && document.querySelector(".align-dialog[open]")');
  await click('.alignment-list button:first-child');
  await click('.wave-actions button:nth-of-type(2)');
  await wait('window.activeOutputs() === 2 && document.querySelector(".review-position time")');
  await wait('document.querySelector(".review-metronome [data-beat]")');
  const plan = await run('beatPlans.at(-1)');
  assert.equal(plan.routes, 0);
  assert(Math.abs(plan.gain - Math.pow(10, -3 / 20)) < 1e-6);
  assert.equal(plan.beats.length, 5 * 4, '有四处未定位时只给五个有拍位的小节打拍');
  const starts = await run('window.middleTimes');
  for (const [a, b] of [[2, 5], [6, 7]]) {
    assert(plan.beats.every(t => t < starts[a] || t >= starts[b]), '未匹配的小节内不打拍');
  }
  await capture('alignment-metronome');
  assert.equal(await run('window.sourceStarts'), 1);
  await click(toggle);
  await wait('!document.querySelector(".review-metronome [data-beat]") && window.activeOutputs() === 1');
  await run(`document.querySelector('${toggle}').focus()`);
  press('Space');
  await wait('window.activeOutputs() === 2');
  assert.equal(await run('window.sourceStarts'), 1, '开关拍声不能重新播放录音');
  await click(pause);
  await wait('!window.audible() && !document.querySelector(".review-metronome [data-beat]")');
  await click(pause);
  await wait('window.activeOutputs() === 2');
  await click(pause);
  await click('.alignment-list button:nth-child(3)');
  await click('.listen-score');
  await wait('window.audible() && window.beatPlans.at(-1)?.routes > 0 && document.querySelector(".review-metronome [data-beat]")');
  const score = await run('beatPlans.at(-1)');
  assert.equal(score.beats.length, 9 * 4, '未定位处听谱仍跟随谱面打拍');
  const plays = await run('beatPlans.length');
  await click(toggle);
  await click(toggle);
  assert.equal(await run('beatPlans.length'), plays, '切换不重奏乐器');
  await click('.listen-score');
  await wait('!window.audible()');
  await click(analyze);
  await wait('document.querySelector(".align-dialog footer strong")');
  assert(await active(), '重新分析后保留开关');
  assert.equal(await run(`document.querySelector('${level}').valueAsNumber`), -3);
  await click('.wave-actions button:first-child');
  await wait('window.activeOutputs() === 2');
  await click('.align-dialog header [aria-label="关闭"]');
  await wait('!window.audible() && !document.querySelector(".align-dialog")');
  assert(!await run('document.title.startsWith("*")'), '对轨试听不修改工程');
  await run('Worker.prototype.postMessage = sendBeforeMeter; AudioBufferSourceNode.prototype.start = startBeforeMeter; true');
  await click(open);
  await wait('document.querySelector(".align-dialog[open]")');
  assert(!await active());
  assert.notEqual(await run(`document.querySelector('${level}').valueAsNumber`), -3);
  console.log('对轨节拍器跟随曲谱和录音、未匹配留空、拍灯和音量、键盘、重算、弹窗隔离与实时输出通过');
};
