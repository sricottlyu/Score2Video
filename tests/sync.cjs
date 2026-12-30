const assert = require('node:assert/strict');
const { clockFixture, verifyMarkers } = require('./desktop/syncMarkers.cjs');
require('./desktop/exportHarness.cjs')(async ({ click, load, value, open, submit, finish, decode, run }) => {
  const long = process.argv.includes('--long');
  const series = long ? [[30, 0, 'mp4'], [60, 0, 'mp4']] :
    [[30, 0, 'mp4'], [30, 250, 'mp4'], [30, -100, 'mp4'], [60, 0, 'mp4'],
      [60, 0, 'mkv'], [60, 0, 'mov']];
  let baseline;
  for (const [fps, trim, format] of series) {
    const id = [long ? '长谱' : '同步', fps, trim, format].join('-');
    let expected;
    await load(id, s => {
      expected = clockFixture(s, long ? 96 : 6, fps);
      s.output.fullFormat = format;
    });
    await click('.inspector-header nav button:nth-child(3)');
    await value('.preview-sync input', trim);
    assert.equal(await run('document.querySelector(".preview-sync input").valueAsNumber'), trim);
    await open();
    const start = Date.now();
    const name = id + '.' + format;
    await submit(name);
    const { file } = await finish(name);
    console.log('启动、编码及探测总时长', (Date.now() - start) / 1000, '秒');
    const times = verifyMarkers(file, decode, expected);
    if (trim) assert.deepEqual(times, baseline, '本机同步微调污染成片');
    else baseline = times;
  }
});
