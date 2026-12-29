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
  // 生产页使用本地文件协议，需实际验证已启动后台排版，避免悄悄退回主线程。
  await run(`window.originalWorker = window.Worker; window.layoutWorkers = 0; window.analysisCalls = 0;
    window.sampleTransfers = 0; window.activeLayouts = new Set();
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        this.addEventListener('message', e => {
          const rows = e.data?.matches;
          if (!Array.isArray(rows)) return;
          // 只固定边界附近的录音时间，滚动、排版、混音和翻段全部使用真实实现。
          if (window.pageFixture && rows.length === 144) {
            window.pageFixture = false;
            for (let i = 0; i < rows.length; i++) {
              const start = .5 + (i - 46) * 2;
              rows[i] = { start, end: start + 2, missing: i < 46 || i > 49, quality: 1, gap: 0 };
            }
          }
          if (window.middleFixture && rows.length === 9) {
            window.middleFixture = false; window.middleTimes = rows.map(m => m.start);
            for (const i of [2,3,4,6]) rows[i] = { ...rows[i], missing:true, quality:0, gap:0 };
            rows[5] = { ...rows[5], gap: .4, quality: .9 };
          }
        });
        if (String(url).includes('alphaTab.worker')) {
          window.layoutWorkers++;
          window.activeLayouts.add(this);
        }
      }
      terminate() {
        window.activeLayouts.delete(this);
        super.terminate();
      }
      postMessage(...args) {
        if (args[0]?.request) {
          window.analysisCalls++;
          if (args[0].samples) window.sampleTransfers++;
        }
        if (window.holdAnalysis && args[0]?.request) {
          window.holdAnalysis = false;
          return; // 模拟尚未收到结果时主动停止重算
        }
        if (window.failLayout && args[0]?.cmd === 'alphaTab.renderScore') {
          window.failLayout = false;
          // 按排版线程实际的异步错误协议返回，重试后恢复正常。
          queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
            data: { cmd: 'alphaTab.error', error: new Error('测试注入的排版错误') }
          })));
          return;
        }
        if (window.delayLayout && args[0]?.cmd === 'alphaTab.renderScore') {
          window.delayLayout = false;
          setTimeout(() => super.postMessage(...args), 300);
        } else super.postMessage(...args);
      }
    }; true`);
  await require('./middleFill.cjs')({run,wait,click,key,open,analyze,apply});
  await click(analyze);
  await wait('document.querySelectorAll(".alignment-list button").length === 9');
  assert(await run('document.querySelector(".align-dialog footer strong")?.innerText.includes("-0.500")'));
  assert(!await run('document.title.startsWith("*")'));
  assert(await run('document.querySelector(".alignment-list button").innerText.includes("BPM")'));
  await wait('document.querySelector(".alignment-sheet[aria-busy=false] svg")');
  const beforeIntro = await run('window.layoutWorkers');
  await click('[aria-label="保留谱前录音"]');
  await wait('document.querySelector(\'[aria-label="保留谱前录音"]\').checked');
  assert(!await run('document.title.startsWith("*")'));
  const enter = (selector, value) => run(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${value});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const capture = async name => {
    if (!process.argv.includes('--inspect-alignment')) return;
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const shot = await win.webContents.capturePage();
    const image = shot.resize({ width: win.getContentSize()[0] });
    require('node:fs').writeFileSync(require('node:path').resolve('out/' + name + '.png'), image.toPNG());
  };
  const active = '.review-page button[aria-pressed=true]';
  const track = '[aria-label="核对音轨"]';
  const score = '.listen-score';
  const pause = '.wave-actions button:nth-of-type(3)';
  const zoom = '[aria-label="波形缩放"]';
  const maximize = '.align-dialog header button[aria-pressed]';
  const recording = '.wave-actions button';
  const point = '.wave-actions button:nth-of-type(2)';
  const fourth = '.alignment-list button:nth-child(4)';
  const time = await run('document.querySelector(".timeline-timecode strong").innerText');
  await wait('document.querySelector(".alignment-sheet svg") && document.querySelectorAll(".review-page button").length === 9');
  const workers = await run('window.layoutWorkers');
  assert(workers > 0, '核对谱面应启用后台排版');
  assert.equal(workers, beforeIntro, '保留谱前录音不应重启排版器');
  await click(fourth);
  await wait(`document.querySelector('${active}')?.innerText.includes('第 4 小节')`);
  assert.equal(await run('document.querySelectorAll(".alignment-wave canvas").length'), 1);
  assert(await run(`document.querySelector('${active}').title.includes('原谱第 1 小节 · 第 2 遍')`));
  assert(!await run(`document.querySelector('${fourth}').innerText.includes('原')`));
  assert(await run(`document.querySelector('.align-dialog').scrollWidth <= document.querySelector('.align-dialog').clientWidth + 1`));
  await capture('alignment-review');
  assert(await run('document.querySelector(".alignment-sheet").scrollHeight <= document.querySelector(".alignment-sheet").clientHeight + 1'));
  await require('./reviewTracks.cjs')({ win, run, click, wait, track, point, pause, capture });
  await click(track);
  await run('document.querySelector(".review-options input:not(:checked)").click()');
  await wait('document.querySelectorAll(".review-badges span").length === 2 && document.querySelector(".alignment-sheet[aria-busy=false] svg")');
  // 模拟耗时排版，任务尚未返回便再次勾选。只渲染最后的选择，线程数量不增加。
  await run('window.delayLayout = true; document.querySelector(".review-options input:checked").click()');
  await wait('!window.delayLayout');
  await run(`{ const input = document.querySelector('.review-options input:not(:checked)');
    for (let i = 0; i < 20; i++) input.click(); }`);
  await click('.review-options button:nth-child(2)');
  await wait('document.querySelectorAll(".review-badges span").length === 3 && document.querySelector(".alignment-sheet[aria-busy=false] svg")');
  assert.equal(await run('window.layoutWorkers'), workers);
  await click(track);
  await click(maximize);
  await wait('document.querySelector(".align-dialog").dataset.expanded === "true"');
  assert(await run('document.querySelector(".align-dialog").offsetHeight >= innerHeight - 1'));
  await click('.fit-tracks');
  await click(score);
  await wait('window.activeOutputs() === 1 && document.querySelector(".score-head:not([hidden])")');
  // 显示选择不应停止正在播放的乐谱试听或令整个核对窗口消失。
  await click(track);
  await run('document.querySelector(".review-options input:checked").click()');
  await wait('document.querySelectorAll(".review-badges span").length === 2');
  assert(await run('document.querySelector(".listen-score").innerText.includes("停止") && window.activeOutputs() === 1'), '切换显示轨道后，当前曲谱试听应继续发声');
  await click('.review-options button:nth-child(2)');
  await click(track);
  await click(score);
  await wait('!window.audible()');
  await click(point);
  await wait('window.activeOutputs() === 1 && document.querySelector(".review-position strong")?.innerText.includes("第 4 小节")');
  await wait('document.querySelectorAll(".review-badges span").length === 3');
  await wait('document.querySelector(".review-position strong").innerText.includes("第 2 拍")');
  await capture('alignment-expanded');
  const beforeSwitch = await run('document.querySelector(".review-position time").textContent');
  await click(track);
  await run('document.querySelector(".review-options input:checked").click()');
  await wait('document.querySelectorAll(".review-badges span").length === 2 && window.activeOutputs() === 1');
  await wait('document.querySelector(".review-position time")?.textContent !== '+JSON.stringify(beforeSwitch));
  await click('.review-options button:nth-child(2)');
  await click(track);
  await click(pause);
  await click('.wave-range > .btn-secondary');
  await wait('document.querySelector(".wave-range > input").valueAsNumber === 0');
  await enter('[aria-label="浏览全曲录音"]', 4);
  await wait('document.querySelector(".wave-range > input").valueAsNumber > 0');
  await enter(zoom, Math.log(18 / 10));
  await click(maximize);
  await resize(originalSize);
  await wait('document.querySelector(".alignment-wave canvas").width === Math.round(document.querySelector(".alignment-wave").clientWidth * devicePixelRatio)');
  await click(score);
  await wait('window.activeOutputs() === 1');
  await click(score);
  await wait('!window.audible()');
  await click(track);
  await run(`[...document.querySelectorAll('.review-options input')].forEach((e,i) => { if (i !== 1 && e.checked) e.click(); })`);
  await wait('document.querySelectorAll(".review-options input:checked").length === 1 && document.querySelector(".alignment-sheet[aria-busy=false] svg")');
  await click(track);
  await click('.review-page button[aria-label="第 3 小节"]');
  await wait(`document.querySelector('.alignment-list button:nth-child(3)').ariaPressed === 'true'`);
  await click('button[aria-label="下一小节"]');
  await wait(`document.querySelector('${active}')?.innerText.includes('第 4 小节')`);
  assert(await run('document.querySelectorAll(".review-options input")[1].checked'));
  assert.equal(await run('document.querySelectorAll(".alignment-wave canvas").length'), 1);
  await click(recording);
  await wait('window.activeOutputs() === 1');
  const beforePick = await run('document.querySelector(".wave-pin input").valueAsNumber');
  assert(Math.abs(beforePick - (.5 + 12 * 60 / 136)) < .05);
  await wait(`[...document.querySelectorAll('.alignment-wave canvas')].some(c => c.width === Math.round(c.clientWidth * devicePixelRatio))`);
  await run(`{ const el = document.querySelector('.alignment-wave canvas');
    const {left, width} = el.getBoundingClientRect();
    for (const type of ['pointerdown','pointerup']) el.dispatchEvent(new PointerEvent(type, {clientX: left + width * .505, bubbles:true})); }`);
  await wait('!window.audible()');
  const picked = await run('document.querySelector(".wave-pin input").valueAsNumber');
  assert(Math.abs(picked - beforePick - .05) < .014, JSON.stringify({beforePick, picked}));
  await click(point);
  await wait('window.activeOutputs() === 1');
  await click(pause);
  await wait('!window.audible()');
  // 缩到不足一小节，从左沿试听超过两屏。白线随录音走，橙线和编辑目标不移动。
  const span = .62;
  await enter(zoom, Math.log(18 / span));
  await wait('document.querySelector(".wave-range > input").valueAsNumber > 3');
  const firstScreen = await run('document.querySelector(".wave-start").innerText');
  await click(point);
  await wait('document.querySelector(".wave-start").innerText !== ' + JSON.stringify(firstScreen));
  await wait('window.activeOutputs() === 1');
  await click(pause);
  await click('.return-orange');
  const before = await run('document.querySelector(".wave-start").innerText');
  await click(recording);
  await wait('document.querySelector(".wave-start").innerText !== ' + JSON.stringify(before));
  await wait('document.querySelector(".review-position strong")?.innerText.includes("第 5 小节")');
  assert(await run('document.querySelector(".wave-pin input").valueAsNumber === ' + picked));
  assert(await run('document.querySelector(".review-page [aria-current]")?.ariaLabel.includes("第 5 小节")'));
  assert(await run(`document.querySelector('${fourth}').ariaPressed === 'true'`));
  await run(`{ const el = document.querySelector('.alignment-wave canvas');
    for (const options of [{deltaX:130},{deltaY:-38,ctrlKey:true}])
      el.dispatchEvent(new WheelEvent('wheel', {...options,clientX:el.getBoundingClientRect().left+110,bubbles:true,cancelable:true}));
    for (const [type, x] of [['pointerdown',150],['pointermove',180],['pointerup',180]])
      el.dispatchEvent(new PointerEvent(type, {clientX:el.getBoundingClientRect().left+x,bubbles:true})); }`);
  await wait('!document.querySelector(".wave-range label input").checked && document.querySelector(".wave-range > input").valueAsNumber > 3.5');
  assert(await run('document.querySelector(".wave-pin input").valueAsNumber === ' + picked));
  // 双指触摸与纯纵向滑动不应在松开时留下新的橙线。
  await run(`{ const el = document.querySelector('.alignment-wave canvas');
    for (const [type, id, x, y] of [['down',1,100,0],['down',2,200,0],['move',2,250,0],['up',1,100,0],
      ['up',2,250,0],['down',3,320,5],['move',3,320,30],['up',3,320,30]])
      el.dispatchEvent(new PointerEvent('pointer'+type, {pointerId:id,pointerType:'touch',
        clientX:el.getBoundingClientRect().left+x,clientY:y,bubbles:true})); }`);
  await wait('document.querySelector(".wave-range > input").valueAsNumber > 3.9');
  assert(await run('document.querySelector(".wave-pin input").valueAsNumber === ' + picked));
  await click('.wave-range label input');
  await wait('document.querySelector(".alignment-wave .alignment-head:not([hidden])") && window.activeOutputs() === 1');
  await click(pause);
  await wait('!window.audible()');
  await click('[aria-label="定位到当前小节"]');
  await wait('document.querySelector(".review-controls strong").innerText.includes("第 5 小节")');
  await click(pause);
  await wait('window.activeOutputs() === 1');
  await click(fourth);
  await wait('!window.audible()');
  await enter('.wave-pin input', picked);
  assert.equal(await run('document.querySelector(".timeline-timecode strong").innerText'), time);
  assert(!await run('document.title.startsWith("*")'));
  await click('.wave-pin button');
  await wait(`document.querySelector('${fourth}')?.innerText.includes("已锁定")`);
  assert.equal(await run('document.querySelector(".wave-pin input").valueAsNumber'), picked);
  assert(await run('document.querySelectorAll(".review-options input")[1].checked'));
  assert(await run('document.querySelector(".wave-range > input").valueAsNumber > 3.5'));

  // 第五节不能早于已锁定的第四节。改正前一次输入不需要重新提取整首录音的特征。
  const transfers = await run('window.sampleTransfers');
  const attempts = await run('window.analysisCalls');
  await click('.alignment-list button:nth-child(5)');
  await enter('.wave-pin input', picked - .1);
  await click('.wave-pin button');
  await wait('document.querySelector(".align-dialog [role=alert]")?.innerText.includes("必须晚于")');
  assert.equal(await run('window.analysisCalls'), attempts);
  await click(analyze);
  await wait(`window.analysisCalls > ${attempts} && document.querySelector('${fourth}')?.innerText.includes("已锁定")`);
  assert.equal(await run('window.sampleTransfers'), transfers, '锚点校验失败后不应重传录音');
  await click(apply);
  await wait('!document.querySelector(".align-dialog") && document.title.startsWith("*")');
  await key('z');
  await wait('!document.title.startsWith("*")');
  await click(open);
  await wait('document.querySelector(".align-dialog[open]")');
  await resize(win.getMinimumSize());
  const checks = { click, wait, run, enter, capture, analyze, apply, key, open };
  await require('./arrangement.cjs')(checks);
  await require('./alignmentRange.cjs')({ ...checks, win });
  await require('./skipMissing.cjs')(checks);
  await require('./reviewMetronome.cjs')({ ...checks, win });
  await resize(originalSize);
  // 局部范围末尾删节后仍能看到重算结果，原工程保持九小节。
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
  await click('.align-dialog header [aria-label="关闭"]');
  await wait('!document.querySelector(".align-dialog")');
  assert(!await run('document.title.startsWith("*")'));
  // 截短录音以产生连续未匹配小节，核对它们仍可看谱、试听和选择起点。
  await enter('.panel-section:has(.audio-card-head) .field-grid-2 label:nth-child(2) input', 10);
  await wait('document.title.startsWith("*")');
  await click(open);
  await wait('document.querySelector(".align-dialog[open]")');
  await click(analyze);
  await wait('document.querySelector(".alignment-list")?.innerText.includes("未匹配")');
  // 整个录音未拟合成功时，已匹配区间仍能估算进度，未定位区间不假设拍位。
  await click('.wave-range > .btn-secondary');
  await click(recording);
  await wait('document.querySelector(".review-position strong")?.innerText.includes("暂无匹配")');
  await wait('document.querySelector(".review-position strong")?.innerText.includes("估计")');
  await click(pause);
  // 末尾只有不足一小节录音。保留跨界小节，草稿切谱不应复用旧的九小节布局。
  const tail = '[data-edge=end]';
  const previewTail = async () => {
    const view = () => run('[document.querySelector(".wave-start").innerText, document.querySelector(".wave-end").innerText, document.querySelector(".wave-range label input").checked]');
    const before = await view();
    await click(tail);
    await click('button[aria-label="放大波形"]');
    await enter('.edge-fill input', 0);
    await click('.cancel-fill');
    assert.deepEqual(await view(), before, '取消首尾试算后还原位置、缩放和跟随');
    await click(tail);
    await wait('document.querySelector(".edge-fill input")?.valueAsNumber > 0');
    await enter('.edge-fill input', 0);
    assert(await run('document.querySelector(".preview-fill").disabled'));
    assert.equal(await run('document.querySelectorAll(".edge-ghost line").length'), 0);
    await enter('.edge-fill input', 460);
    await wait('document.querySelector(".wave-overview .edge-ghost line")');
    const ghost = () => run('[...document.querySelectorAll(".wave-overview .edge-ghost line")].map(l => l.getAttribute("x1")).join(",")');
    const previous = await ghost();
    assert(await run('document.querySelectorAll(".alignment-wave .edge-ghost line").length > 0'), '打开试算时波形应定位到可见小节线');
    const slider = await run(`(() => {
      const el = document.querySelector('.edge-fill input[type=range]');
      el.scrollIntoView({block:'nearest'});
      const r = el.getBoundingClientRect();
      return { start: Math.round(r.left + r.width * .4),
        end: Math.round(r.right - 9), y: Math.round(r.top+r.height/2) };
    })()`);
    assert(await run('document.elementFromPoint('+slider.start+','+slider.y+')?.matches(".edge-fill .bpm-range")'), 'BPM 滑块被遮挡');
    const samples = [];
    const mouse = win.webContents.debugger;
    mouse.attach('1.3');
    try {
      // Chromium 拖动时 button 和 buttons 都要报告左键，否则原生滑块会提前失去指针捕获。
      const move = (type, x, buttons) => mouse.sendCommand('Input.dispatchMouseEvent',
        { type, x, y: slider.y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
      await move('mouseMoved', slider.start, 0);
      await move('mousePressed', slider.start, 1);
      for (const fraction of [.25, .5, .75, 1]) {
        await move('mouseMoved', Math.round(slider.start + fraction * (slider.end-slider.start)), 1);
        const bpm = await run('new Promise(resolve => requestAnimationFrame(() => resolve(document.querySelector(".edge-fill input[type=number]").valueAsNumber)))');
        samples.push({ bpm, lines: await ghost() });
      }
      await move('mouseReleased', slider.end, 0);
    } finally { mouse.detach(); }
    assert(new Set(samples.map(s => s.bpm)).size >= 3 && new Set(samples.map(s => s.lines)).size >= 2,
      "尚未松开滑块时，参考 BPM 和试算小节线就应连续变化：" + JSON.stringify(samples));
    await wait('document.querySelector(".edge-fill input[type=number]").valueAsNumber > 460 && document.querySelector(".edge-fill input[type=number]").value === document.querySelector(".edge-fill input[type=range]").value');
    assert.notEqual(await ghost(), previous, '拖动速度后草稿小节边界须变化');
    assert.equal(await run('document.querySelectorAll(".alignment-list button").length'),9);
    await enter('.edge-fill input', 120);
    await wait('document.querySelector(".edge-fill")?.innerText.includes("跳过第 7–9 小节")');
    await click('.preview-fill');
    await wait('document.querySelectorAll(".review-page button").length === 6 && document.querySelector(".alignment-sheet[aria-busy=false] svg")');
    assert(await run('document.querySelector(".fill-summary").innerText.includes("只走谱")'));
    assert(await run('document.querySelector(".alignment-list button:last-child").innerText.includes("匀速推算")'));
    assert(await run('document.body.innerText.includes("展开后 9 小节")'));
    assert(!await run(`document.querySelector('${apply}').disabled`));
  };
  await previewTail();
  await capture('alignment-fill');
  assert(await run('document.querySelector(".arrange-history")?.textContent.includes("跳过第 7–9 小节")'));
  await click('[aria-label="试听节拍器"]');
  await click('.listen-fill');
  await wait('window.activeOutputs() === 2 && document.querySelector(".review-position strong")?.innerText.includes("第 6 小节")');
  await click('[aria-label="试听节拍器"]');
  await click('.undo-fill');
  await wait('!window.audible() && document.querySelectorAll(".review-page button").length === 9 && document.querySelector("[data-edge=end]")');
  assert(!await run('document.querySelector(".arrange-history")'), '撤回补齐应同步移除跳过记录');
  await click('.alignment-sidebar input');
  await click('.review-filter button');
  await wait('document.querySelector(".alignment-list button[aria-pressed=true]")?.innerText.includes("未匹配")');
  await wait(`document.querySelector('.wave-pin input')?.value === '' && document.querySelector('${active}') && document.querySelector('.alignment-sheet svg')`);
  assert(await run(`document.querySelector('.wave-pin button').disabled && document.querySelector('${apply}').disabled`));
  assert.equal(await run(`document.querySelector('${active}').title`),
    await run(`document.querySelector('.alignment-list button[aria-pressed=true]').title`));
  await click(score);
  await wait('window.activeOutputs() === 1');
  await run(`{ const el = document.querySelector('.alignment-wave canvas');
    const rect = el.getBoundingClientRect();
    for (const type of ['pointerdown','pointerup']) el.dispatchEvent(new PointerEvent(type, {clientX:rect.left + rect.width * .4, bubbles:true})); }`);
  await wait('!window.audible() && !document.querySelector(".wave-pin button").disabled');
  await click('.clear-orange');
  assert(await run('document.querySelector(".wave-pin input").value === "" && document.querySelector(".wave-pin button").disabled && !document.querySelector(".orange-line")'), '清除误点只移除橙线');
  // 缩短录音后即使波形还有内容，试听也要在裁剪线收声，不能越界播到文件尾。
  await enter('.wave-pin input', 9.5);
  await click(point);
  await wait('window.activeOutputs() === 1');
  await wait('!window.audible() && !document.querySelector(".review-position")', 2500);
  await require('./reviewPages.cjs')({ click, run, wait, enter, analyze, track, point, pause, win });
  await click(open);
  await wait('document.querySelector(".align-dialog[open]")');
  await click(analyze);
  await wait('document.querySelector("[data-edge=end]")');
  await previewTail();
  await click(apply);
  await wait('!document.querySelector(".align-dialog") && document.body.innerText.includes("展开后 6 小节")');
  await key('z');
  await wait('document.body.innerText.includes("展开后 9 小节")');
  await key('z');
  await wait('!document.title.startsWith("*")');
  console.log('后台排版、连续切轨、结尾补齐试听、撤回和整步应用撤销通过');
  console.log('试听切轨音频采样、长谱分段跳转、参考 BPM 实时预览、删除未匹配橙线通过');
  console.log('对轨放大、多轨滚动谱、分路试听、跨屏续播、平移缩放、定位、取点、重算、局部跳过和撤销通过');
}

module.exports = { fixture, checkAlignment };
