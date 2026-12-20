// 只在测试时先挂载监听器，再从项目的 package.json 加载真实主进程。
// 让应用自己创建窗口、加载开发服务和预加载脚本，不接管导航或文件对话框。
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync } = require('node:fs');
const path = require('node:path');

const profile = mkdtempSync(path.join(__dirname, '..', 'out', 'dev-start-'));
app.setPath('userData', profile);
process.env.PORTABLE_EXECUTABLE_DIR = profile;
// 此进程只加载内置示例。模拟用户放弃修改后关闭，实际触发工程保护。
dialog.showMessageBox = async () => ({ response: 1 });

// app.exit 也会触发窗口关闭事件，只报告第一个结果。
let finished = false;
function finish(error) {
  if (finished) return;
  finished = true;
  if (error) {
    console.error('开发启动测试失败', error);
    app.exit(1);
  } else {
    app.quit();
  }
}

// 通过 Chromium 的输入路径拖动原生滑块，同时检查实时预览和单步历史。
async function checkSlider(page) {
  const slider = 'document.querySelector(\'.inspector-panel input[name="anchorRatio"]\')';
  const { x, y, width, original } = await page.executeJavaScript(`(() => {
    const input = ${slider};
    input.scrollIntoView({ block: 'center' });
    const r = input.getBoundingClientRect();
    return { x: r.left, y: r.top + r.height / 2, width: r.width, original: input.valueAsNumber };
  })()`);
  const value = () => page.executeJavaScript(`${slider}.valueAsNumber`);
  const mouse = (type, ratio) => page.debugger.sendCommand('Input.dispatchMouseEvent', {
    type, x: x + width * ratio, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1
  });
  page.debugger.attach('1.3');
  try {
    await mouse('mousePressed', 0.25);
    const start = await value();
    await mouse('mouseMoved', 0.65);
    const middle = await value();
    await mouse('mouseMoved', 0.85);
    await mouse('mouseReleased', 0.85);
    const end = await value();
    assert(start < middle && middle < end, '滑动中应持续更新预览');
    const history = action => page.executeJavaScript(`(async () => {
      document.querySelector('.history-actions button:${action}-child').click();
      await new Promise(requestAnimationFrame);
    })()`);
    await history('first');
    assert.equal(await value(), original, '一次撤销应回到拖动起点');
    await history('last');
    assert.equal(await value(), end, '重做应恢复拖动终点');
  } finally {
    page.debugger.detach();
  }
}

setTimeout(() => finish('30 秒内未能打开工作站并加载示例'), 30_000);
app.once('browser-window-created', (_, window) => {
  const page = window.webContents;
  // 界面检查依赖动画帧，测试窗口被遮挡时仍需刷新。
  page.setBackgroundThrottling(false);
  page.on('console-message', event => {
    if (event.level === 'error') console.error(event.message);
  });
  page.on('did-fail-load', (_, code, reason, url, mainFrame) => {
    if (mainFrame) finish(`${url} ${reason} (${code})`);
  });
  page.on('render-process-gone', (_, details) => finish(details.reason));
  window.once('closed', () => finish('测试完成前窗口已关闭'));

  page.once('did-finish-load', async () => {
    try {
      const url = new URL(page.getURL());
      if (url.protocol !== 'http:' || url.origin !== new URL(process.env.ELECTRON_RENDERER_URL).origin) {
        return finish('窗口未加载当前开发服务 ' + url.href);
      }
      await page.executeJavaScript(`(async () => {
        async function visible(selector) {
          const deadline = performance.now() + 10000;
          while (true) {
            const el = document.querySelector(selector);
            if (el?.checkVisibility({ visibilityProperty: true }) && !el.disabled) return el;
            if (performance.now() > deadline) {
              throw new Error('等待控件超时 ' + selector + ' ' + document.body.innerText.slice(-400));
            }
            await new Promise(requestAnimationFrame);
          }
        }
        await visible('.empty-stage-actions .import-score');
        if (typeof window.score2videoApi?.openScoreDialog !== 'function') {
          throw new Error('曲谱导入接口未就绪');
        }
        const demo = await visible('.empty-stage-actions .btn-secondary');
        demo.click();
        await visible('.timeline-canvas');
        await visible('.alphatab-host svg');
        document.querySelector('.inspector-header nav button:nth-child(2)').click();
        await visible('input[name="anchorRatio"]');
      })()`);
      await checkSlider(page);
      console.log('开发启动测试通过', url.href, '主窗口、曲谱导入入口、预加载接口、示例谱面、时间轴、滑动预览和撤销重做');
      finish();
    } catch (error) {
      finish(error);
    }
  });
});

require('..');
