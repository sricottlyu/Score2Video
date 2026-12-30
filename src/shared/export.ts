import type { PreparedMix } from '@core/audio/offlineMix';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import type { VideoSheet } from '@core/video/frame';

export const EXPORT_CHANNELS = {
  start: 'export:start', cancel: 'export:cancel', result: 'export:result', status: 'export:status'
} as const;

// 只携带不可变工程数据、已排版谱片和演奏事件。桌面层自行选择路径和编码器。
export interface ExportRequest {
  name: string;
  snapshot: EditableProjectSnapshot;
  sheet: VideoSheet | null;
  mix: PreparedMix | null;
  recordingChannels: number;
}

export type ExportStage = 'preparing' | 'mixing' | 'rendering' | 'finishing';

export interface ExportProgress {
  stage: ExportStage;
  fraction: number;
}

export interface ExportStatus extends ExportProgress {
  id: string;
  path: string;
  state: 'running' | 'canceling' | 'canceled' | 'completed' | 'failed';
  elapsed: number;
  remaining: number | null;
  message?: string;
}

export interface ExportApi {
  start: (request: ExportRequest) => Promise<boolean>;
  cancel: (id: string) => Promise<void>;
  result: (id: string, action: 'open' | 'reveal') => Promise<void>;
  onStatus: (callback: (info: ExportStatus) => void) => () => void;
}
