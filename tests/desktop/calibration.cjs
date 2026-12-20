const assert = require('node:assert/strict');

module.exports = async function checkCalibration({ run, click, wait }, playing) {
  await click('.inspector-header nav button:nth-child(3)');
  assert(await run('!!document.querySelector(".open-calibration")'), '声音面板缺少校准入口');
  await click('.open-calibration');
  await wait('document.querySelector(".sync-calibration[open]")');
  const position = () => run('document.querySelector(".timeline-timecode strong")?.innerText');
  const pausedAt = await position();
  // 采样点在设备缓冲之前，拍灯跟随缓冲后的声音。分开检查，不能假定设备延迟小于采样窗口。
  const peakOutputs = duration => run(`(async () => {
    const end = performance.now() + ${duration};
    let peak = 0;
    while (performance.now() < end) {
      peak = Math.max(peak, window.activeOutputs());
      await new Promise(requestAnimationFrame);
    }
    return peak;
  })()`);
  await wait('document.querySelector(".sync-lamps [aria-current]")?.innerText === "1"');
  assert.equal(await peakOutputs(1150), 1);
  await wait('document.querySelector(".sync-lamps [aria-current]")?.innerText === "2"');
  if (playing) {
    assert.equal(await position(), pausedAt);
    assert(!await run('document.title.startsWith("*")'));
    await click('.sync-calibration .btn-primary');
  } else {
    await click('.sync-calibration .preview-sync button:last-child');
    await wait('localStorage.getItem("score2video.previewSyncMs") === "-25"');
    await click('.sync-calibration .preview-sync button:first-child');
    await click('.sync-calibration button[data-bpm="120"]');
    await wait(`document.querySelector('.sync-calibration button[data-bpm="120"]')?.ariaPressed === "true"
      && document.querySelector('.sync-lamps [aria-current]')?.innerText === '1'`);
    assert.equal(await peakOutputs(650), 1);
    await click('.calibration-toggle');
    await wait('!window.audible() && !document.querySelector(".sync-lamps [aria-current]")');
    assert.equal(await peakOutputs(650), 0);
    await click('.calibration-toggle');
    await wait('window.audible()');
    await run('document.querySelector(".sync-calibration").dispatchEvent(new Event("cancel", {cancelable:true}))');
  }
  await wait('!document.querySelector(".sync-calibration") && !window.audible()');
  // 至少观察一个完整拍间隔，防止把相邻两拍之间的自然静音误判为停止。
  assert.equal(await peakOutputs(1150), 0);
  if (playing) {
    assert.equal(await position(), pausedAt);
    assert(!await run('document.title.startsWith("*")'));
  } else {
    assert(await run('!!document.querySelector(".empty-stage-actions")'));
  }
  console.log(playing ? '双路播放切入独立节拍器，关闭后工程保持暂停且未修改' : '空工程校准、微调、切速、停止和退出通过');
};
