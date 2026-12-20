/// <reference types="vite/client" />
import type { SynthPlan } from '@core/audio/synthEngine';
import { getBankBytes, resolveBank } from '@renderer/banks/catalog';
import type { Mix, OutputCommand, WorkerCommand, WorkerReply } from './audioQueue';
import outputUrl from './output.worklet.ts?worker&url';

const modules = new WeakMap<AudioContext, Promise<void>>();
function installOutput(ctx: AudioContext) {
  let ready = modules.get(ctx);
  if (!ready) {
    ready = ctx.audioWorklet.addModule(outputUrl).catch(error => {
      modules.delete(ctx);
      throw error;
    });
    modules.set(ctx, ready);
  }
  return ready;
}

export function canStream(ctx: AudioContext) {
  return !!ctx.audioWorklet && typeof Worker !== 'undefined';
}

export class SynthStream {
  private worker?: Worker;
  private node?: AudioWorkletNode;
  private version = 0;
  private loaded = new Set<string>();
  private pending?: (reply?: WorkerReply | Error) => void;
  private mix?: Mix;

  constructor(private readonly ctx: AudioContext, private readonly warn: (message: string) => void) {}

  private output(command: OutputCommand) {
    this.node?.port.postMessage(command, command.type === 'link' ? [command.port] : []);
  }

  private send(command: WorkerCommand) {
    this.worker?.postMessage(command, command.type === 'link' ? [command.port] :
      command.type === 'play' ? [...command.files.values()] : []);
  }

  private connect() {
    if (this.worker) return;
    const link = new MessageChannel();
    this.node = new AudioWorkletNode(this.ctx, 'score-output', {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2]
    });
    this.worker = new Worker(new URL('./synth.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data.id !== this.version) return;
      this.loaded = new Set(data.loaded);
      this.pending?.(data);
    };
    this.worker.onerror = this.node.onprocessorerror = () => {
      const pending = this.pending;
      this.pending = undefined;
      const message = '合成设备运行失败，请重新播放。';
      this.close();
      if (pending) pending(new Error(message));
      else this.warn(message);
    };
    this.output({ type: 'link', port: link.port1 });
    this.send({ type: 'link', port: link.port2, rate: this.ctx.sampleRate });
    this.node.connect(this.ctx.destination);
  }

  async play(plan: SynthPlan, start: number, origin: () => number) {
    const id = ++this.version;
    this.pending?.();
    this.mix = undefined;
    const refs = new Map(plan.routes.map(r => [r.font.id, r.font]));
    const files = new Map<string, ArrayBuffer>();
    const missing = new Set<string>();
    const errors: string[] = [];
    await Promise.all([installOutput(this.ctx), ...[...refs.values()].map(async ref => {
      if (this.loaded.has(ref.id) && resolveBank(ref)) return;
      try {
        const bytes = await getBankBytes(ref);
        // 目录里的原始字节还会被其它轨道和试听共享，不能把原始缓冲区转移出去。
        if (id === this.version) files.set(ref.id, Uint8Array.from(bytes).buffer);
      } catch (error) {
        missing.add(ref.id);
        errors.push(error instanceof Error ? error.message : String(error));
      }
    })]);
    if (id !== this.version) return;
    this.connect();
    plan.routes = plan.routes.filter(r => !missing.has(r.font.id));
    for (const key of this.loaded) if (!refs.has(key) || missing.has(key)) this.loaded.delete(key);
    const ready = new Promise<WorkerReply | Error | undefined>(resolve => { this.pending = resolve; });
    this.send({ type: 'play', id, plan, start, files });
    const reply = await ready;
    if (reply instanceof Error) throw reply;
    if (!reply || id !== this.version) return;
    this.pending = undefined;
    if (this.mix) this.send({ type: 'mix', mix: this.mix });
    if (errors.length || reply.errors.length) this.warn([...errors, ...reply.errors].join('；'));
    this.output({ type: 'start', id, origin: Math.round(origin() * this.ctx.sampleRate) });
  }

  update(mix: Mix) {
    this.mix = mix;
    this.send({ type: 'mix', mix });
  }

  stop() {
    this.pending?.();
    this.pending = undefined;
    this.output({ type: 'stop', id: ++this.version });
    this.send({ type: 'stop' });
  }

  close() {
    this.stop();
    this.output({ type: 'close' });
    this.node?.disconnect();
    this.worker?.terminate();
    this.node = this.worker = undefined;
    this.loaded.clear();
  }
}
