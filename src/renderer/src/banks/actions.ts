import { useState } from 'react';
import type { BankRef } from '@core/audio/mixSettings';
import type { BankDestination, BankResult } from '@shared/banks';
import { useProjectStore } from '@renderer/store/projectStore';
import { bankApi, commitBankChange, refreshBanks, resolveBank } from './catalog';
import { replaceRefs } from './bindings';

export function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function useBankActions() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const get = useProjectStore.getState;

  async function run(task: () => Promise<void>) {
    setNotice('');
    setBusy(true);
    try {
      await task();
    } catch (error) {
      setNotice(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  function apply(
    task: () => Promise<BankResult | null>, action: 'promote' | 'locate' | 'temporary', show?: (ref: BankRef) => void
  ) {
    const { projectId } = get();
    return run(async () => {
      const result = await task();
      if (!result) return;
      const { refs, errors } = result;
      const state = get();
      if (state.projectId !== projectId) return;
      if (refs.length) {
        const relevant = action === 'temporary'
          ? refs.filter(ref => resolveBank(ref)?.source !== 'library') : refs;
        await commitBankChange(() => {
          if (state.scoreBundle && relevant.length) state.updateSound(replaceRefs(state.snapshot.sound, relevant, action));
        });
        if (get().projectId !== projectId) return;
        show?.(refs[0]);
      }
      const success = action === 'promote' ? '已入库或已存在' : action === 'locate' ? '已重新定位' : '已在工程中可用';
      const details = [...errors.slice(0, 3)];
      if (errors.length > 3) details.push(`另有 ${errors.length - 3} 项异常`);
      if (refs.length) details.unshift(`${refs.length} 个音源${success}`);
      setNotice(details.join(' · '));
    });
  }

  return {
    busy,
    notice,
    add(destination: BankDestination, show?: (ref: BankRef) => void) {
      return apply(() => bankApi().add(destination), destination === 'library' ? 'promote' : 'temporary', show);
    },
    promote(id: string) {
      return apply(async () => ({ refs: [await bankApi().promote(id)], errors: [] }), 'promote');
    },
    locate(ids: string[], folder: boolean, show: (ref: BankRef) => void) {
      return apply(() => bankApi().locate(ids, folder), 'locate', show);
    },
    reveal(id?: string) {
      return run(() => bankApi().reveal(id));
    },
    changeDirectory(reset: boolean) {
      return run(async () => {
        if (await bankApi().changeDirectory(reset)) await refreshBanks();
      });
    }
  };
}
