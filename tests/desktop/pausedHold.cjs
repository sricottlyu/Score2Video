// 对照已画出的谱面与游标，避免只验证内部拍位正确却漏掉暂停时的画面滞后。
module.exports = async function checkPausedHold(page) {
  await page.executeJavaScript(`(async () => {
    const { useProjectStore } = await import('/src/store/projectStore.ts');
    const get = useProjectStore.getState;
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const check = (ok, message) => { if (!ok) throw Error(message); };
    const original = get().currentTimeSec;
    const time = get().tempoEngine.beatToTimeSec(20);
    const frame = () => document.querySelector('.score-scroll-layer').style.transform +
      document.querySelector('.score-overlay-canvas').toDataURL();
    const keyframes = get().snapshot.keyframes;
    get().seekToTimeSec(time);
    await paint();
    const before = frame();

    get().setHold(2, 2);
    await paint();
    check(!get().isPlaying && get().currentTimeSec === time && get().snapshot.keyframes === keyframes,
      '编辑停留不应移动游标或改变速度关键帧');
    const after = frame();
    check(after !== before, '暂停时在前段新增停留，谱面仍停在原拍位');
    get().undo();
    await paint();
    check(get().currentTimeSec === time && frame() === before, '撤销停留未还原谱面与游标');
    get().redo();
    await paint();
    check(get().currentTimeSec === time && frame() === after, '重做停留未恢复谱面与游标');
    const insert = document.querySelector('.timeline-toolbar button[title^="在当前播放头"]');
    const hold = document.querySelector('.timeline-toolbar button[title^="暂停后"]');
    const reading = () => document.querySelector('.timeline-meter-pill').innerText;
    get().seekToTimeSec(get().tempoEngine.beatToTimeSec(2) - 1);
    await paint();
    check(insert.disabled && !hold.disabled && hold.classList.contains('is-on') && reading().includes('停留'),
      '停留内应能编辑停留、禁止插入关键帧并显示倒计时');
    hold.click();
    await paint();
    const dialog = document.querySelector('dialog[aria-label="停留区间"]');
    check(dialog?.innerText.includes('删除停留'), '停留按钮没有打开当前停留区间');
    dialog.querySelector('[aria-label="关闭"]').click();
    await paint();
    get().undo();
    get().seekToTimeSec(-.1);
    await paint();
    check(hold.disabled && reading().includes('预备拍'), '预备拍期间不应允许添加停留');
    const beat = get().tempoEngine.getBarStartBeat(3);
    const at = get().tempoEngine.beatToTimeSec(beat);
    get().seekToTimeSec(at - .0004);
    await paint();
    check(!insert.disabled && !hold.disabled && !hold.classList.contains('is-on'), '正常走谱未恢复时间轴操作');
    // 同一帧内再次定位，不能使用上一次渲染时捕获的秒数。
    const nextBeat = get().tempoEngine.getBarStartBeat(4);
    get().seekToTimeSec(get().tempoEngine.beatToTimeSec(nextBeat) + .0004);
    insert.click();
    check(get().snapshot.keyframes.find(k => k.id === get().selectedKeyframeId)?.beat === nextBeat,
      '关键帧按钮必须读取点击时刻并按毫秒精度吸附最新小节线');
    get().undo();
    get().seekToTimeSec(original);
    await paint();
  })()`, true);
  console.log('暂停时编辑、撤销和重做停留，谱面与游标按同一时刻同步刷新');
};
