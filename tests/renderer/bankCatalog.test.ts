import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN, defaultSound, trackMix, type BankInfo, type SoundSettings } from '@core/audio/mixSettings';
import type { BankCatalog } from '@shared/banks';
import { createStore } from 'zustand/vanilla';
import { commitBankChange, getBankBytes, startBankCatalog, resolveBank, refreshBanks } from '@renderer/banks/catalog';
import { bankRef, describeVoice, projectBanks, replaceRefs, withBinding } from '@renderer/banks/bindings';

const project = createStore(() => ({
  projectId: 'first', snapshot: { sound: defaultSound() }, scoreBundle: {}
}));

const piano = { bank: 0, program: 0, name: 'Piano' };
const drums = { bank: 128, program: 0, name: 'Standard' };
const builtin: BankInfo = { ...BUILTIN, presets: [piano, drums], source: 'builtin', size: 123 };
const custom: BankInfo = { ...builtin, id: 'a'.repeat(64), path: 'bass.sf3', source: 'temporary' };
const ref = bankRef(custom);
const missing = { ...custom, error: '内容已变化', presets: [] };
const makeCatalog = (...banks: BankInfo[]): BankCatalog => ({ banks, directory: '', warnings: [] });
const scan = vi.fn(async () => makeCatalog(builtin, custom));
const bytes = vi.fn(async (): Promise<Uint8Array> => Uint8Array.of(1, 2, 3));
const events = new EventTarget();
let stop: (() => void) | undefined;
function install(sound: SoundSettings) {
  project.setState({ snapshot: { sound } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('window', Object.assign(events, { score2videoApi: { banks: { bytes, scan } } }));
  project.setState(project.getInitialState(), true);
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.unstubAllGlobals();
});

describe('渲染端音源目录', () => {
  it('打开即扫描、无需打开声音面板，切回重查，按需且仅加载一次', async () => {
    stop = startBankCatalog(project);
    expect(scan).toHaveBeenCalledOnce();
    expect(bytes).not.toHaveBeenCalled();
    const [a, b] = await Promise.all([getBankBytes(BUILTIN), getBankBytes(BUILTIN)]);
    expect(a).toBe(b);
    expect(bytes).toHaveBeenCalledOnce();
    expect(resolveBank(BUILTIN)).toEqual(builtin);
    window.dispatchEvent(new Event('focus'));
    expect(scan).toHaveBeenCalledTimes(2);
    stop();
    window.dispatchEvent(new Event('focus'));
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('音量变化不触发扫描，切换音源释放旧字节，加载失败后允许重试', async () => {
    stop = startBankCatalog(project);
    await getBankBytes(BUILTIN);
    install({ ...defaultSound(), gainDb: -3 });
    expect(scan).toHaveBeenCalledOnce();
    install({ ...defaultSound(), font: ref });
    await getBankBytes(ref);
    install(defaultSound());
    bytes.mockRejectedValueOnce(new Error('读取失败'));
    await expect(getBankBytes(BUILTIN)).rejects.toThrow('读取失败');
    await getBankBytes(BUILTIN);
    expect(bytes).toHaveBeenCalledTimes(4);
  });

  it('更改演奏顺序不重扫音源或释放采样，新工程必须重新加载', async () => {
    stop = startBankCatalog(project);
    const first = await getBankBytes(BUILTIN);
    project.setState({ scoreBundle: {} });
    expect(scan).toHaveBeenCalledOnce();
    expect(await getBankBytes(BUILTIN)).toBe(first);
    project.setState({ projectId: 'second', scoreBundle: {} });
    expect(scan).toHaveBeenCalledTimes(2);
    expect(await getBankBytes(BUILTIN)).not.toBe(first);
  });

  it('添加工程音源只扫描一次，未改工程引用的入库操作仍刷新目录', async () => {
    stop = startBankCatalog(project);
    await commitBankChange(() => install({ ...defaultSound(), temporary: [ref] }));
    expect(scan).toHaveBeenCalledTimes(2);
    expect(scan).toHaveBeenLastCalledWith([ref]);
    await commitBankChange(() => {});
    expect(scan).toHaveBeenCalledTimes(3);
  });

  it('读取期间替换目录，等待最新扫描完成后再判断音源可用性', async () => {
    let finish!: (value: BankCatalog) => void;
    scan.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    stop = startBankCatalog(project);
    const result = getBankBytes(ref);
    const first = finish;
    scan.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    install({ ...defaultSound(), font: ref });
    first(makeCatalog(builtin));
    await Promise.resolve();
    finish(makeCatalog(builtin, custom));
    await expect(result).resolves.toEqual(Uint8Array.of(1, 2, 3));
  });

  it('过期的试听读取完成时不能清除同一音源正在进行的新请求', async () => {
    install({ ...defaultSound(), font: ref });
    stop = startBankCatalog(project);
    await getBankBytes(BUILTIN);
    let finish!: (value: Uint8Array) => void;
    const slow = () => new Promise<Uint8Array>(resolve => { finish = resolve; });
    bytes.mockImplementationOnce(slow).mockImplementationOnce(slow);
    const one = getBankBytes(ref);
    const old = finish;
    install(defaultSound());
    const two = getBankBytes(ref);
    old(Uint8Array.of(1));
    await one;
    const three = getBankBytes(ref);
    finish(Uint8Array.of(2));
    expect(await two).toBe(await three);
    expect(bytes).toHaveBeenCalledTimes(3);
  });

  it('旧扫描结果不能覆盖新目录，变化的音源不复用过期字节', async () => {
    install({ ...defaultSound(), font: ref });
    stop = startBankCatalog(project);
    await getBankBytes(ref);
    let finish!: (value: BankCatalog) => void;
    scan.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const slow = refreshBanks();
    scan.mockResolvedValueOnce(makeCatalog(builtin, missing));
    await refreshBanks();
    finish(makeCatalog(builtin, custom));
    await slow;
    expect(resolveBank(ref)).toBeUndefined();
    await expect(getBankBytes(ref)).rejects.toThrow('内容已变化');
    await refreshBanks();
    await getBankBytes(ref);
    expect(bytes).toHaveBeenCalledTimes(2);
  });

  it('正在写入时延迟复查，损坏文件不会无限重试', async () => {
    vi.useFakeTimers();
    try {
      scan.mockResolvedValue(makeCatalog(builtin, { ...missing, error: '文件不完整，可能正在写入' }));
      stop = startBankCatalog(project);
      await vi.advanceTimersByTimeAsync(10000);
      expect(scan).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      scan.mockResolvedValue(makeCatalog(builtin, custom));
    }
  });
});

describe('工程音源与音色绑定', () => {
  it('未声明不能回退钢琴，显式零值可用，鼓组与同编号旋律各自匹配', () => {
    const auto = { mode: 'auto' } as const;
    expect(describeVoice(auto, { program: null, bank: 0, reason: '只有轨名' }, builtin).reason).toBe('只有轨名');
    expect(describeVoice(auto, { program: 0, bank: 0 }, builtin).preset).toEqual(piano);
    expect(describeVoice(auto, { program: 0, bank: 128 }, builtin).preset).toEqual(drums);
    expect(describeVoice(auto, { program: 1, bank: 128 }, builtin).reason).toContain('128/1');
    expect(describeVoice({ mode: 'none' }, { program: 0, bank: 0 }, builtin).preset).toBeUndefined();
  });

  it('手动指定独立于默认音源，保留轨道增益和独奏，重连只修改相同指纹', () => {
    const sound = { ...defaultSound(), temporary: [ref] };
    sound.tracks[1] = { ...trackMix(sound, 1), gainDb: -5, solo: true };
    const binding = { mode: 'manual', font: ref, preset: drums } as const;
    const bound = { ...sound, ...withBinding(sound, 1, binding) };
    expect(bound.tracks[1]).toMatchObject({ gainDb: -5, solo: true, binding });
    expect(describeVoice(binding, { program: null, bank: 0 }, custom).preset).toEqual(drums);
    expect(projectBanks(bound).refs).toEqual([ref]);
    const moved = { ...ref, path: 'new.sf3' };
    const next = { ...bound, ...replaceRefs(bound, [moved], 'promote') };
    expect(next.temporary).toEqual([]);
    expect(next.font).toBe(BUILTIN);
    expect(next.tracks[1].binding).toEqual({ ...binding, font: moved });
    expect(projectBanks(next).refs).toEqual([moved]);
    expect(bankRef(builtin)).toEqual(BUILTIN);
    expect(Object.keys(ref).sort()).toEqual(['id', 'name', 'path']);
  });
});
