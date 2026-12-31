import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Writable } from 'node:stream';
import type { PreparedMix } from '@core/audio/mixPlan';
import type { RecordingReader } from '@core/audio/offlineMix';
import { AUDIO_EXTENSIONS } from '@shared/ipcTypes';
import { recordingHash } from '../recordings';
import { decodeArgs } from './codecs';

// 不使用 shell，也不显示控制台。close 表示进程及两条管道均已结束，才能清理工作文件。
function launch(exe: string, args: string[], signal: AbortSignal) {
  signal.throwIfAborted();
  const child = spawn(exe, ['-hide_banner', '-v', 'error', '-nostdin', '-xerror', '-n', ...args], {
    windowsHide: true, stdio: 'pipe'
  });
  let reason = '';
  let failed = false;
  child.stderr.setEncoding('utf8').on('data', value => { reason = (reason + value).slice(-2000); });
  child.on('error', (e: NodeJS.ErrnoException) => {
    failed = true;
    reason = e.code === 'ENOENT' ? '未找到 FFmpeg，请检查软件安装。' : e.message;
  });
  // 管道断开也会触发写入回调。保留编码器退出时提供的具体原因。
  child.stdin.on('error', () => { failed = true; });
  const stop = () => {
    // 选段会提前停止读取。Windows 即使已退出，未消费的标准输出仍会阻止 close。
    child.stdout.destroy();
    if (child.exitCode === null && !child.killed) child.kill();
  };
  signal.addEventListener('abort', stop, { once: true });
  const closed = new Promise<Error | null>(resolve => {
    child.once('close', code => {
      signal.removeEventListener('abort', stop);
      const info = reason.trim() || '进程退出码 ' + code;
      resolve(code === 0 && !failed ? null : new Error('FFmpeg 处理失败。' + info));
    });
  });
  return { input: child.stdin, output: child.stdout, stop, closed };
}

// 写入回调确认数据已离开缓冲区，之后可安全重用同一块原生画布内存。
export function writeChunk(output: Writable, bytes: Uint8Array) {
  return new Promise<void>((resolve, reject) => {
    output.write(bytes, error => error ? reject(error) : resolve());
  });
}

export async function encode(
  exe: string, args: string[], destination: string, data: AsyncIterable<Uint8Array>, signal: AbortSignal
) {
  const proc = launch(exe, [...args, destination], signal);
  proc.output.resume();
  try {
    for await (const bytes of data) {
      signal.throwIfAborted();
      await writeChunk(proc.input, bytes);
    }
    proc.input.end();
    const error = await proc.closed;
    if (error) throw error;
  } catch (error) {
    proc.stop();
    const failure = await proc.closed;
    signal.throwIfAborted();
    if (failure && proc.input.errored) throw failure;
    throw error;
  }
}

type Recording = NonNullable<PreparedMix['recording']>;

export async function openRecording(exe: string, recording: Recording, channels: number, signal: AbortSignal) {
  const { filePath: file, fingerprint } = recording;
  const missing = '所需录音丢失或内容已变化，请重新关联录音文件。';
  if (!file || !fingerprint || !path.isAbsolute(file) ||
      !AUDIO_EXTENSIONS.includes(path.extname(file).slice(1).toLowerCase())) throw new Error(missing);
  const actual = await recordingHash(file, signal).catch(() => null);
  signal.throwIfAborted();
  if (actual !== fingerprint) throw new Error(missing);

  // 首次请求时才启动解码，跳过的部分在 FFmpeg 内丢弃。管道停止读取时会自然暂停解码。
  let proc: ReturnType<typeof launch> | undefined;
  let parts: AsyncIterator<Buffer>;
  let pending: Uint8Array = new Uint8Array();
  let next = 0;
  const read: RecordingReader = async (first, frames) => {
    signal.throwIfAborted();
    if (!proc) {
      proc = launch(exe, decodeArgs(file, channels, first), signal);
      proc.input.end();
      parts = proc.output[Symbol.asyncIterator]();
      next = first;
    }
    if (next !== first) throw new Error('录音采样读取顺序不一致。');
    next += frames;
    const result = new Float32Array(2 * frames);
    const bytes = new Uint8Array(result.buffer);
    let offset = 0;
    while (offset < bytes.length) {
      if (!pending.length) {
        const item = await parts.next();
        if (item.done) {
          const error = await proc.closed;
          signal.throwIfAborted();
          if (error) throw error;
          if (offset % 8) throw new Error('录音解码不完整。');
          return result.subarray(0, offset / 4);
        }
        pending = item.value;
      }
      const n = Math.min(pending.length, bytes.length - offset);
      bytes.set(pending.subarray(0, n), offset);
      pending = pending.subarray(n);
      offset += n;
    }
    return result;
  };
  return { read, async close() {
    proc?.stop();
    await proc?.closed;
  } };
}
