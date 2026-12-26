const assert = require('node:assert/strict');

// 只固定识别器哪些行未匹配。使用真实演示谱、录音、生产弹窗、拟合和工程撤销。
module.exports = async function middleFill({run,wait,click,key,open,analyze,apply}) {
  await run('window.middleFixture=true');
  await click(analyze);
  await wait('document.querySelectorAll(".alignment-list button").length===9 && !window.middleFixture');
  const nth = i => click('.alignment-list button:nth-child('+i+')');
  const see = () => click('.try-middle');
  const use = () => click('.use-middle');
  const undo = () => click('.undo-middle');
  const input = async value => run(`{ const el=document.querySelector('.wave-pin input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${value});
    el.dispatchEvent(new Event('input',{bubbles:true})); }`);
  const waveView = () => run(`[
    document.querySelector('.wave-start').innerText,
    document.querySelector('.wave-end').innerText,
    document.querySelector('.wave-range label input').checked
  ]`);
  await nth(3);
  const nextGap = () => click('.review-filter button');
  await nextGap();
  assert(await run('document.querySelector(".review-controls").innerText.includes("第 7 小节")'), '跳转应越过同一段内连续未匹配的小节');
  await nextGap();
  assert(await run('document.querySelector(".review-controls").innerText.includes("第 3 小节")'), '最后一个缺口之后回到第一处');
  await nth(6);
  await run(`{ const el=document.querySelector('.extra input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'.175');
    el.dispatchEvent(new Event('input',{bubbles:true})); }`);
  await click('.extra button');
  await nth(3); await nth(6);
  assert.equal(await run('document.querySelector(".extra input").valueAsNumber'), .175, '重新选中后应显示已经采用的停留秒数');
  assert(await run('document.querySelector(".alignment-list button:nth-child(6)").innerText.includes("已设停留")'));
  await click('.extra button:nth-of-type(2)');
  assert(await run('document.querySelector(".alignment-list button:nth-child(6)").innerText.includes("已按变速处理")'));
  await nth(3);
  const initialView = await waveView();
  await see();
  const lines = () => run('[...document.querySelectorAll(".wave-overview .edge-ghost line")].map(l=>+l.getAttribute("x1")*18/100)');
  const t = await run('window.middleTimes'), automatic = await lines();
  assert.equal(automatic.length,3);
  assert(await run('document.querySelectorAll(".alignment-wave .edge-ghost line").length===3'));
  assert(Math.abs(automatic[0] - (t[1]+(t[5]-t[1])/4))<1e-5);
  await see();
  assert.equal((await lines()).length,0);
  assert.deepEqual(await waveView(), initialView, '取消临时试算应恢复原视野与跟随');
  assert(await run('document.querySelector(".alignment-list button:nth-child(3)").innerText.includes("未匹配")'));
  const orange = Math.round((t[1]+(t[5]-t[1])*.27)*1000)/1000;
  await input(orange);
  await run('window.holdAnalysis = true');
  await click(analyze);
  await wait('!window.holdAnalysis && document.querySelector(".align-dialog progress")');
  await click('.align-dialog progress ~ button');
  await wait('document.querySelector(".wave-pin input")');
  assert.equal(await run('document.querySelector(".wave-pin input").valueAsNumber'), orange, '停止重算后保留手工参考点');
  await see();
  await nth(7);
  assert(!await run('document.querySelector(".use-middle")'), '换一个缺口不应带入之前的试算');
  await nth(3);
  assert.equal((await lines()).length, 0, '返回原缺口时保留参考，不自动重启预览');
  assert.equal(await run('document.querySelector(".wave-pin input").valueAsNumber'), orange);
  await see(); await nth(4);
  const middle = await lines();
  assert(Math.abs(middle[0]-orange)<1e-5 && Math.abs(middle[1]-(orange+(t[5]-orange)/3))<1e-5);
  await input(orange-.05);
  await wait('document.querySelector(".middle-fill [role=alert]") && !document.querySelector(".use-middle")');
  await click('.clear-orange');
  await use();
  await wait('document.querySelector(".alignment-list button:nth-child(3)").innerText.includes("中段参考")');
  const bpm = (4 * 60 * 3 / (t[5] - orange)).toFixed(1);
  assert(await run(`document.querySelector(".alignment-list button:nth-child(3)").innerText.includes("${bpm} BPM")`),
    '仍有其他缺口时，已采用的插线也应按拟合速度试听');
  assert(!await run('document.title.startsWith("*")'));
  await nth(7); await see(); await use(); await undo();
  assert(await run('document.querySelector(".alignment-list button:nth-child(7)").innerText.includes("未匹配")'));
  await undo(); await nth(3);
  assert.equal(await run('document.querySelector(".wave-pin input").valueAsNumber'),orange);
  await see(); await use(); await nth(7); await see(); await use();
  await click(apply); await wait('!document.querySelector(".align-dialog") && document.title.startsWith("*")');
  await key('z'); await wait('!document.title.startsWith("*")');
  await click(open); await wait('document.querySelector(".align-dialog[open]")');
  console.log('曲中缺口自动等分、持久橙线、无效点、双处预览撤回、确认与工程撤销通过');
};
