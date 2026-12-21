const assert = require('node:assert/strict');

// 与示例使用同一音符轮廓，独立合成测试音频，不依赖操作系统录音或用户素材。
function fixture(rate) {
  const score = [[40,40,43,45,43,40,50,48],[40,40,52,54,52,50,48,0],[40,40,43,45,52,50,48,0],
    [50,0,52,0,53,0,52,0],[40,0,0,0,43,0,45,0],[40,0,0,0,0,0,0,0]];
  const notes = [0,1,2,0,1,2,3,4,5].flatMap(i => score[i]);
  const samples = new Float32Array(rate * 18);
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (!note) continue;
    const a = Math.round(rate * (.5 + i * 30 / 136));
    const freq = 440 * 2 ** ((note - 69) / 12);
    for (let j = 0; j < rate * .3; j++) {
      const t = j / rate;
      samples[a + j] += .27 * Math.exp(-10 * t) *
        (Math.sin(t * 6.283 * freq) + Math.sin(t * 12.566 * freq)) +
        .21 * Math.exp(-100 * t) * Math.sin(18036*t);
    }
  }
  return samples;
}

async function checkAlignment({ click, run, wait, key, win }) {
  const originalSize = win.getSize();
  const resize = async size => {
    win.setSize(...size);
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  };
  await resize(win.getMinimumSize());
  const open = 'button[title^="按曲谱和录音"]';
  const analyze = '.align-dialog fieldset .btn-primary';
  const apply = '.align-dialog footer .btn-primary';
  await click(open);
  await wait('document.querySelector(".align-dialog[open]")');
  await click(analyze);
  await wait('document.querySelectorAll(".alignment-list button").length === 9');
  assert(await run('document.querySelector(".align-dialog footer strong")?.innerText.includes("-0.500")'));
  assert(!await run('document.title.startsWith("*")'));
  assert(await run('document.querySelector(".alignment-list button").innerText.includes("BPM")'));
  await click('[aria-label="保留谱前录音"]');
  await wait('document.querySelector(\'[aria-label="保留谱前录音"]\').checked');
  assert(!await run('document.title.startsWith("*")'));
  const active = '.excerpt-page button[aria-pressed=true]';
  const track = '.excerpt-controls select';
  const score = '.excerpt-controls button:last-of-type';
  const recording = '.wave-actions button';
  const point = '.wave-actions button:nth-of-type(2)';
  const fourth = '.alignment-list button:nth-child(4)';
  const time = await run('document.querySelector(".timeline-timecode strong").innerText');
  await wait('document.querySelector(".alignment-sheet svg") && document.querySelectorAll(".excerpt-page button").length === 3');
  await click(fourth);
  await wait(`document.querySelector('${active}')?.innerText.includes('第 4 小节')`);
  assert.equal(await run('document.querySelectorAll(".alignment-wave canvas").length'), 1);
  assert(await run(`document.querySelector('${active}').title.includes('原谱第 1 小节 · 第 2 遍')`));
  assert(!await run(`document.querySelector('${fourth}').innerText.includes('原')`));
  assert(await run(`document.querySelector('.align-dialog').scrollWidth <= document.querySelector('.align-dialog').clientWidth + 1`));
  if (process.argv.includes('--inspect-alignment')) {
    const path = require('node:path');
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const image = await win.webContents.capturePage();
    require('node:fs').writeFileSync(path.resolve('out/alignment-review.png'), image.toPNG());
  }
  await resize(originalSize);
  await wait('document.querySelector(".alignment-wave canvas").width === Math.round(document.querySelector(".alignment-wave").clientWidth * devicePixelRatio)');
  await click(score);
  await wait('window.activeOutputs() === 1');
  await click(score);
  await wait('!window.audible()');
  await run(`{ const el = document.querySelector('${track}'); el.value = '1'; el.dispatchEvent(new Event('change', {bubbles:true})); }`);
  await wait(`document.querySelector('${track}').value === '1' && document.querySelector('.alignment-sheet svg')`);
  await click('.excerpt-page button:first-of-type');
  await wait(`document.querySelector('.alignment-list button:nth-child(3)').ariaPressed === 'true'`);
  await click('button[aria-label="下一小节"]');
  await wait(`document.querySelector('${active}')?.innerText.includes('第 4 小节')`);
  assert.equal(await run(`document.querySelector('${track}').value`), '1');
  assert.equal(await run('document.querySelectorAll(".alignment-wave canvas").length'), 1);
  await click(recording);
  await wait('window.activeOutputs() === 1');
  const beforePick = await run('document.querySelector(".wave-pin input").valueAsNumber');
  assert(Math.abs(beforePick - (.5 + 12 * 60 / 136)) < .05);
  await wait(`[...document.querySelectorAll('.alignment-wave canvas')].some(c => c.width === Math.round(c.clientWidth * devicePixelRatio))`);
  await run(`{ const el = document.querySelector('.alignment-wave canvas');
    const {left, width} = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown', {clientX: left + width * .505, bubbles:true})); }`);
  await wait('!window.audible()');
  const picked = await run('document.querySelector(".wave-pin input").valueAsNumber');
  assert(Math.abs(picked - beforePick - .05) < .014, JSON.stringify({beforePick, picked}));
  await click(point);
  await wait('window.activeOutputs() === 1');
  await click(point);
  await wait('!window.audible()');
  assert.equal(await run('document.querySelector(".timeline-timecode strong").innerText'), time);
  assert(!await run('document.title.startsWith("*")'));
  await click('.wave-pin button');
  await wait(`document.querySelector('${fourth}')?.innerText.includes("已锁定")`);
  assert.equal(await run('document.querySelector(".wave-pin input").valueAsNumber'), picked);
  assert.equal(await run(`document.querySelector('${track}').value`), '1');
  await click(apply);
  await wait('!document.querySelector(".align-dialog") && document.title.startsWith("*")');
  await key('z');
  await wait('!document.title.startsWith("*")');
  await click(open);
  await wait('document.querySelector(".align-dialog[open]")');
  // 局部范围末尾删节后仍能看到重算结果，原工程保持九小节。
  const enter = (selector, value) => run(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${value});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await enter('.align-dialog fieldset label:nth-child(2) input', 6);
  await click('.arrange-options summary');
  await enter('[aria-label="调整结束小节"]', 6);
  await enter('[aria-label="调整起始小节"]', 6);
  await click('.align-dialog .alignment-row:has([aria-label="调整起始小节"]) button:last-child');
  await wait('document.querySelector(".align-dialog fieldset label:nth-child(2) input").value === "5"');
  await click(analyze);
  await wait('document.querySelectorAll(".alignment-list button").length === 5');
  assert(await run('document.querySelector(".alignment-list button:last-child").ariaPressed === "true"'));
  await click(analyze);
  await click('.align-dialog header button');
  await wait('!document.querySelector(".align-dialog")');
  assert(!await run('document.title.startsWith("*")'));
  // 截短录音以产生连续未匹配小节，核对它们仍可看谱、试听和选择起点。
  await enter('.panel-section:has(.audio-card-head) .field-grid-2 label:nth-child(2) input', 10);
  await wait('document.title.startsWith("*")');
  await click(open);
  await wait('document.querySelector(".align-dialog[open]")');
  await click(analyze);
  await wait('document.querySelector(".alignment-list")?.innerText.includes("未匹配")');
  await click('.alignment-sidebar input');
  await run(`[...document.querySelectorAll('.alignment-list button')].find(el => el.innerText.includes('未匹配')).click()`);
  await wait(`document.querySelector('.wave-pin input')?.value === '' && document.querySelector('${active}') && document.querySelector('.alignment-sheet svg')`);
  assert(await run(`document.querySelector('.wave-pin button').disabled && document.querySelector('${apply}').disabled`));
  assert.equal(await run(`document.querySelector('${active}').title`),
    await run(`document.querySelector('.alignment-list button[aria-pressed=true]').title`));
  await click(score);
  await wait('window.activeOutputs() === 1');
  await run(`{ const el = document.querySelector('.alignment-wave canvas');
    const rect = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown', {clientX:rect.left + rect.width * .4, bubbles:true})); }`);
  await wait('!window.audible() && !document.querySelector(".wave-pin button").disabled');
  await click('.align-dialog header button');
  await key('z');
  await wait('!document.title.startsWith("*")');
  console.log('对轨看谱、反复遍次、切轨、分路试听、波形取点、锁定重算、局部跳过和撤销通过');
}

module.exports = { fixture, checkAlignment };
