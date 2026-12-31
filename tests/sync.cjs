const assert = require('node:assert/strict');
const { app } = require('electron');
const { clockFixture, verifyMarkers } = require('./desktop/syncMarkers.cjs');
const long = process.argv.includes('--long');

// 只采样导出工具进程的常驻内存，不把 Chromium、编码器或读回成片的测试进程算进去。
async function measureExport(name, submit, finish) {
  const start = Date.now();
  const memory = [];
  const timer = long && setInterval(() => {
    const worker = app.getAppMetrics().find(process => process.name === 'Score2Video Export');
    if (worker) memory.push(worker.memory.workingSetSize / 1024);
  }, 500);
  try {
    await submit(name);
    const { file } = await finish(name);
    console.log('启动、编码及探测总时长', (Date.now() - start) / 1000, '秒');
    if (memory.length) {
      const samples = [.25, .5, .75, 1].map(q => Math.round(memory[Math.ceil(memory.length * q) - 1]));
      console.log('导出进程工作集，每四分之一时长采样和峰值（MiB）', samples, Math.ceil(Math.max(...memory)));
    }
    return file;
  } finally {
    if (timer) clearInterval(timer);
  }
}

require('./desktop/exportHarness.cjs')(async ({ click, load, value, open, submit, finish, decode, run }) => {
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
    const file = await measureExport(id + '.' + format, submit, finish);
    const times = verifyMarkers(file, decode, expected);
    if (trim) assert.deepEqual(times, baseline, '本机同步微调污染成片');
    else baseline = times;
  }
}, long ? 720000 : 180000);
