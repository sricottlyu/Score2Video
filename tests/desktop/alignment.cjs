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

async function checkAlignment({ click, run, wait, key }) {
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
  await click('.alignment-wave + div button');
  await wait('window.audible()');
  await click('.alignment-wave + div button');
  await click('.alignment-list button:nth-child(4)');
  await click('.alignment-wave + div + div button');
  await wait('document.querySelector(".alignment-list button:nth-child(4)")?.innerText.includes("锚点")');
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
  console.log('后台自动对轨、偏移、小节预览、试听、手动锚点、确认撤销和取消通过');
}

module.exports = { fixture, checkAlignment };
