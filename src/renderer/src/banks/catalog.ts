import { createStore, type StoreApi } from 'zustand/vanilla';
import type { BankInfo, BankRef, SoundSettings } from '@core/audio/mixSettings';
import type { BankCatalog } from '@shared/banks';
import { projectBanks } from './bindings';

type ProjectSource = Pick<StoreApi<{
  projectId: string;
  snapshot: { sound: SoundSettings };
}>, 'getState' | 'subscribe'>;

const empty = { banks: [], directory: '', warnings: [], loading: false };
export const bankCatalog = createStore<BankCatalog & { loading: boolean }>(() => empty);

const samples = new Map<string, Promise<Uint8Array>>();
const unused: ReturnType<typeof projectBanks> = { refs: [], used: new Set() };
let usage = unused;
let generation = 0;
let loading: Promise<void> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;

export function resolveBank(ref: BankRef): BankInfo | undefined {
  return bankCatalog.getState().banks.find(bank => bank.id === ref.id && !bank.error);
}

export function bankApi() {
  const api = window.score2videoApi?.banks;
  if (!api) throw new Error('音源库需要桌面版支持');
  return api;
}

function sameRefs(a: BankRef[], b: BankRef[]) {
  return a.length === b.length && a.every(({ id, name, path }, i) =>
    id === b[i].id && name === b[i].name && path === b[i].path);
}

// 目录检查不加载采样。并发请求共享同一个 Promise，试听临时使用的字节交给引擎后即可释放。
export async function getBankBytes(ref: BankRef): Promise<Uint8Array> {
  while (loading && !resolveBank(ref)) await loading;
  const item = bankCatalog.getState().banks.find(bank => bank.id === ref.id);
  if (!item || item.error) throw new Error(item?.error ?? `音源不可用 · ${ref.name}`);
  const current = samples.get(ref.id);
  if (current) return current;
  const request = bankApi().bytes(ref.id);
  samples.set(ref.id, request);
  try {
    const bytes = await request;
    if (!usage.used.has(ref.id) && samples.get(ref.id) === request) samples.delete(ref.id);
    return bytes;
  } catch (error) {
    if (samples.get(ref.id) === request) samples.delete(ref.id);
    throw error;
  }
}

export function refreshBanks(retryWriting = true): Promise<void> {
  const version = ++generation;
  clearTimeout(retry);
  bankCatalog.setState({ loading: true });
  async function scan() {
    try {
      const catalog = await bankApi().scan(usage.refs);
      if (version !== generation) return;
      const valid = new Set(catalog.banks.filter(bank => !bank.error).map(bank => bank.id));
      for (const id of samples.keys()) if (!valid.has(id)) samples.delete(id);
      bankCatalog.setState({ ...catalog, loading: false });
      if (retryWriting && catalog.banks.some(bank => bank.error?.includes('写入'))) {
        retry = setTimeout(() => void refreshBanks(false), 1500);
      }
    } catch (error) {
      if (version !== generation) return;
      const message = error instanceof Error ? error.message : String(error);
      bankCatalog.setState({ loading: false, warnings: [message] });
    }
  }
  loading = scan().finally(() => {
    if (version === generation) loading = undefined;
  });
  return loading;
}

// 工程订阅会同步触发扫描。仅入库而未改变引用时，仍需主动刷新一次。
export function commitBankChange(update: () => void) {
  const previous = loading;
  update();
  return loading && loading !== previous ? loading : refreshBanks();
}

export function startBankCatalog(project: ProjectSource): () => void {
  const refresh = () => { void refreshBanks(); };
  usage = projectBanks(project.getState().snapshot.sound);
  const unsubscribe = project.subscribe((next, previous) => {
    const sound = next.snapshot.sound;
    const before = previous.snapshot.sound;
    const switched = next.projectId !== previous.projectId;
    if (!switched && sound.font === before.font && sound.temporary === before.temporary &&
      sound.tracks === before.tracks) return;

    const refs = usage.refs;
    usage = projectBanks(sound);
    for (const id of samples.keys()) if (switched || !usage.used.has(id)) samples.delete(id);
    if (switched || !sameRefs(refs, usage.refs)) refresh();
  });
  window.addEventListener('focus', refresh);
  refresh();
  return () => {
    unsubscribe();
    window.removeEventListener('focus', refresh);
    clearTimeout(retry);
    generation++;
    loading = undefined;
    usage = unused;
    samples.clear();
    bankCatalog.setState(empty);
  };
}
