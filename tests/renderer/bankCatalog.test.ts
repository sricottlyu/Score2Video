import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN, defaultSound, trackMix, type BankInfo, type SoundSettings } from '@core/audio/mixSettings';
import type { BankCatalog } from '@shared/banks';
import { useProjectStore } from '@renderer/store/projectStore';
import { getBankBytes, startBankCatalog, resolveBank, refreshBanks } from '@renderer/banks/catalog';
import { bankRef, describeVoice, projectRefs, replaceRefs, withBinding } from '@renderer/banks/bindings';

vi.mock('@renderer/store/projectStore', async () => {
  const { create } = await import('zustand');
  return { useProjectStore: create(() => ({ snapshot: {}, scoreBundle: null })) };
});

const piano = { bank: 0, program: 0, name: 'Piano' };
const drums = { bank: 128, program: 0, name: 'Standard' };
const builtin: BankInfo = { ...BUILTIN, presets: [piano, drums], source: 'builtin', size: 123 };
const custom: BankInfo = { ...builtin, id: 'a'.repeat(64), path: 'bass.sf3', source: 'temporary' };
const ref = bankRef(custom);
const missing = { ...custom, error: '内容已变化', presets: [] };
const makeCatalog = (...banks: BankInfo[]): BankCatalog => ({ banks, directory: '', warnings: [] });
const scan = vi.fn(async () => makeCatalog(builtin, custom));
const bytes = vi.fn(async () => Uint8Array.of(1, 2, 3));
const events = new EventTarget();
let stop: (() => void) | undefined;
function install(sound: SoundSettings) {
  useProjectStore.setState({ snapshot: { ...useProjectStore.getState().snapshot, sound } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('window', Object.assign(events, { score2videoApi: { banks: { bytes, scan } } }));
  install(defaultSound());
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.unstubAllGlobals();
});

describe('渲染端音源目录', () => {
  it('打开即扫描、无需打开声音面板，切回重查，按需且仅加载一次', async () => {
    stop = startBankCatalog();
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
    stop = startBankCatalog();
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

  it('旧扫描结果不能覆盖新目录，变化的音源不复用过期字节', async () => {
    install({ ...defaultSound(), font: ref });
    stop = startBankCatalog();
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
      stop = startBankCatalog();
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
    expect(projectRefs(bound)).toEqual([ref]);
    const moved = { ...ref, path: 'new.sf3' };
    const next = { ...bound, ...replaceRefs(bound, [moved], 'promote') };
    expect(next.temporary).toEqual([]);
    expect(next.font).toBe(BUILTIN);
    expect(next.tracks[1].binding).toEqual({ ...binding, font: moved });
    expect(projectRefs(next)).toEqual([moved]);
    expect(bankRef(builtin)).toEqual(BUILTIN);
    expect(Object.keys(ref).sort()).toEqual(['id', 'name', 'path']);
  });
});
