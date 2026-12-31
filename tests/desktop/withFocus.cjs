// 隐藏或被遮住的 Electron 窗口不一定产生 focusout。只给测试页模拟焦点，保留真实的回车和失焦提交流程。
module.exports = async function withFocus(page, action) {
  page.debugger.attach('1.3');
  try {
    await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    return await action();
  } finally {
    if (!page.isDestroyed() && page.debugger.isAttached()) page.debugger.detach();
  }
};
