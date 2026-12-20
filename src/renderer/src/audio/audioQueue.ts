import type { SynthPlan } from '@core/audio/synthEngine';

export interface AudioBlock { id: number; frame: number; left: Float32Array; right: Float32Array }
export interface Mix { gains: number[]; countGain: number; songGain: number }
export type WorkerCommand =
  | { type: 'link'; port: MessagePort; rate: number }
  | { type: 'play'; id: number; start: number; plan: SynthPlan; files: Map<string, ArrayBuffer> }
  | { type: 'mix'; mix: Mix }
  | { type: 'stop' };
export interface WorkerReply { id: number; loaded: string[]; errors: string[] }
export type OutputCommand =
  | { type: 'link'; port: MessagePort }
  | { type: 'start'; id: number; origin: number }
  | { type: 'stop'; id: number }
  | { type: 'close' };

// 数据和播放指令来自不同端口。允许首批数据先到，切换后丢弃上个计划尚未播放的部分。
export class AudioQueue {
  private blocks: AudioBlock[] = [];
  private id = 0;
  private origin = Infinity;

  constructor(private readonly request: (id: number) => void) {}

  push(block: AudioBlock) {
    if (block.id >= this.id) this.blocks.push(block);
  }

  start(id: number, origin: number) {
    this.id = id;
    this.origin = origin;
    this.blocks = this.blocks.filter(block => block.id >= id);
  }

  stop(id: number) {
    this.start(id, Infinity);
  }

  read(frame: number, left: Float32Array, right: Float32Array) {
    while (this.blocks.length) {
      const block = this.blocks[0];
      const offset = this.origin + block.frame - frame;
      if (block.id !== this.id || offset >= left.length) break;
      // 即使某次解压太慢，已经错过的采样也不再补播，避免与外部录音累积漂移。
      const end = Math.min(left.length, offset + block.left.length);
      for (let i = Math.max(0, offset); i < end; i++) {
        left[i] = block.left[i - offset];
        right[i] = block.right[i - offset];
      }
      if (offset + block.left.length > left.length) break;
      this.blocks.shift();
      this.request(this.id);
    }
  }
}
