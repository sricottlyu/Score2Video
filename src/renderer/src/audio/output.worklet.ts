import { AudioQueue, type AudioBlock, type OutputCommand } from './audioQueue';

// TypeScript 的 DOM 类型只声明了主线程一侧的 AudioWorkletNode。
declare const currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, ctor: typeof AudioWorkletProcessor): void;

class ScoreOutput extends AudioWorkletProcessor {
  private active = true;
  private worker?: MessagePort;
  private readonly queue = new AudioQueue(id => this.worker?.postMessage(id));

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<OutputCommand>) => {
      switch (data.type) {
        case 'link':
          this.worker = data.port;
          data.port.onmessage = ({ data }: MessageEvent<AudioBlock>) => this.queue.push(data);
          break;
        case 'start': this.queue.start(data.id, data.origin); break;
        case 'stop': this.queue.stop(data.id); break;
        case 'close':
          this.active = false;
          this.worker?.close();
          break;
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.active) this.queue.read(currentFrame, outputs[0][0], outputs[0][1]);
    return this.active;
  }
}

registerProcessor('score-output', ScoreOutput);
