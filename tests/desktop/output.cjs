// 在系统静音之前观察真实的 Web Audio 采样，不修改系统设备音量。
module.exports = async function monitorOutput(page) {
  await page.executeJavaScript(`{
    window.meters = [];
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
      if (this.context instanceof AudioContext && destination === this.context.destination) {
        const meter = this.context.createAnalyser();
        meter.fftSize = 4096;
        connect.call(this, meter);
        window.meters.push(meter);
      }
      return connect.call(this, destination, ...args);
    };
    window.activeOutputs = () => meters.filter(m => {
      if (m.context.state !== 'running') return false;
      const data = new Float32Array(m.fftSize);
      m.getFloatTimeDomainData(data);
      return data.some(x => Math.abs(x) > 0.0001);
    }).length;
    window.audible = () => activeOutputs() > 0;
    void 0;
  }`);
};
