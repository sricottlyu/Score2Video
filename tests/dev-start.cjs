// 只在测试时先挂载监听器，再从项目的 package.json 加载真实主进程。
// 让应用自己创建窗口、加载开发服务和预加载脚本，不接管导航或文件对话框。
const { app } = require('electron');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const profile = path.join(__dirname, '..', 'out', 'dev-start-profile');
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);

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

setTimeout(() => finish('30 秒内未能打开工作站并加载示例'), 30_000);
app.once('browser-window-created', (_, window) => {
  const page = window.webContents;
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
          while (true) {
            const el = document.querySelector(selector);
            if (el?.checkVisibility({ visibilityProperty: true }) && !el.disabled) return el;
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
      })()`);
      console.log('开发启动测试通过', url.href, '主窗口、曲谱导入入口、预加载接口、示例时间轴和谱面');
      finish();
    } catch (error) {
      finish(error);
    }
  });
});

require('..');
