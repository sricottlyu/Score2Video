import type { BankInfo, BankRef } from '@core/audio/mixSettings';

export interface BankCatalog {
  directory: string;
  banks: BankInfo[];
  warnings: string[];
}

export type BankDestination = 'library' | 'temporary';
export interface BankResult {
  refs: BankRef[];
  errors: string[];
}

// 文件选择留在主进程。播放、定位和复制只接受已索引的音源标识。
export interface BankApi {
  scan(refs: BankRef[]): Promise<BankCatalog>;
  bytes(id: string): Promise<Uint8Array>;
  add(destination: BankDestination): Promise<BankResult | null>;
  locate(ids: string[], folder: boolean): Promise<BankResult | null>;
  promote(id: string): Promise<BankRef>;
  reveal(id?: string): Promise<void>;
  changeDirectory(reset: boolean): Promise<boolean>;
}

export const BANK_CHANNELS = {
  scan: 'score2video:banks:scan',
  bytes: 'score2video:banks:bytes',
  add: 'score2video:banks:add',
  locate: 'score2video:banks:locate',
  promote: 'score2video:banks:promote',
  reveal: 'score2video:banks:reveal',
  changeDirectory: 'score2video:banks:directory'
} as const satisfies Record<keyof BankApi, string>;
