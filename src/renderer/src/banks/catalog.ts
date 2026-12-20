import { create } from 'zustand';
import type { BankInfo, BankRef, SoundSettings } from '@core/audio/mixSettings';
import type { BankCatalog } from '@shared/banks';
import { useProjectStore } from '@renderer/store/projectStore';
import { projectRefs } from './bindings';

const empty = { banks: [], directory: '', warnings: [], loading: false };
export const useCatalog = create<BankCatalog & { loading: boolean }>(() => empty);
export const useBanks = () => useCatalog(state => state.banks);

const samples = new Map<string, Promise<Uint8Array>>();
let generation = 0;
let loading: Promise<void> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;

export function resolveBank(ref: BankRef): BankInfo | undefined {
  return useCatalog.getState().banks.find(bank => bank.id === ref.id && !bank.error);
}

export function bankApi() {
  const api = window.score2videoApi?.banks;
  if (!api) throw new Error('音源库需要桌面版支持');
  return api;
}

function usedBanks(sound: SoundSettings) {
  const ids = new Set([sound.font.id]);
  for (const { binding } of Object.values(sound.tracks)) {
    if (binding.mode === 'manual') ids.add(binding.font.id);
  }
  return ids;
}

// 目录检查不加载采样。并发请求共享同一个 Promise，试听临时使用的字节交给引擎后即可释放。
export async function getBankBytes(ref: BankRef): Promise<Uint8Array> {
  if (!resolveBank(ref) && loading) await loading;
  const item = useCatalog.getState().banks.find(bank => bank.id === ref.id);
  if (!item || item.error) throw new Error(item?.error ?? `音源不可用 · ${ref.name}`);
  const current = samples.get(ref.id);
  if (current) return current;
  const request = bankApi().bytes(ref.id);
  samples.set(ref.id, request);
  try {
    const bytes = await request;
    if (!usedBanks(useProjectStore.getState().snapshot.sound).has(ref.id)) samples.delete(ref.id);
    return bytes;
  } catch (error) {
    if (samples.get(ref.id) === request) samples.delete(ref.id);
    throw error;
  }
}

export function refreshBanks(retryWriting = true): Promise<void> {
  const version = ++generation;
  clearTimeout(retry);
  useCatalog.setState({ loading: true });
  const refs = projectRefs(useProjectStore.getState().snapshot.sound);
  async function scan() {
    try {
      const catalog = await bankApi().scan(refs);
      if (version !== generation) return;
      const valid = new Set(catalog.banks.filter(bank => !bank.error).map(bank => bank.id));
      for (const id of samples.keys()) if (!valid.has(id)) samples.delete(id);
      useCatalog.setState({ ...catalog, loading: false });
      if (retryWriting && catalog.banks.some(bank => bank.error?.includes('写入'))) {
        retry = setTimeout(() => void refreshBanks(false), 1500);
      }
    } catch (error) {
      if (version !== generation) return;
      const message = error instanceof Error ? error.message : String(error);
      useCatalog.setState({ loading: false, warnings: [message] });
    }
  }
  loading = scan();
  return loading;
}

export function startBankCatalog(): () => void {
  const refresh = () => { void refreshBanks(); };
  const unsubscribe = useProjectStore.subscribe((next, previous) => {
    const sound = next.snapshot.sound;
    const before = previous.snapshot.sound;
    if (next.scoreBundle !== previous.scoreBundle) {
      samples.clear();
      refresh();
    } else if (sound !== before) {
      const used = usedBanks(sound);
      for (const id of samples.keys()) if (!used.has(id)) samples.delete(id);
      if (JSON.stringify(projectRefs(sound)) !== JSON.stringify(projectRefs(before))) refresh();
    }
  });
  window.addEventListener('focus', refresh);
  refresh();
  return () => {
    unsubscribe();
    window.removeEventListener('focus', refresh);
    clearTimeout(retry);
    generation++;
    loading = undefined;
    samples.clear();
    useCatalog.setState(empty);
  };
}
