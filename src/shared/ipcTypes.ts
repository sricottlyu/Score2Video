// 主进程与渲染进程共享的 IPC 通道名与数据结构定义

export const SCORE_EXTENSIONS = ['gp', 'gpx', 'gp5', 'gp4', 'gp3', 'musicxml', 'xml', 'mxl'];
export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'aac', 'm4a'];

export const IPC_CHANNELS = {
  OPEN_SCORE_DIALOG: 'score2video:open-score-dialog',
  READ_FILE_BYTES: 'score2video:read-file-bytes',
  OPEN_AUDIO_DIALOG: 'score2video:open-audio-dialog',
  READ_AUDIO_BYTES: 'score2video:read-audio-bytes',
  FIND_RECORDING: 'score2video:find-recording',
  SAVE_PROJECT_DIALOG: 'score2video:save-project-dialog',
  OPEN_PROJECT_DIALOG: 'score2video:open-project-dialog',
  PROJECT_LAUNCH: 'score2video:project-launch',
  PROJECT_LAUNCH_READY: 'score2video:project-launch-ready',
  CONFIRM_CHANGE: 'score2video:confirm-change',
  PROJECT_LIST: 'score2video:project-list',
  PROJECT_RECENT: 'score2video:project-recent',
  RECOVERY_INTERVAL: 'score2video:recovery-interval',
  RECOVERY_WRITE: 'score2video:recovery-write',
  RECOVERY_READ: 'score2video:recovery-read',
  RECOVERY_DISCARD: 'score2video:recovery-discard',
  ALIGNMENT_ACTIVITY: 'score2video:alignment-activity',
  CLOSE_READY: 'score2video:close-ready',
  CLOSE_REQUEST: 'score2video:close-request',
  CLOSE_RESPONSE: 'score2video:close-response'
} as const;

export const ALIGNMENT_ACTIVITIES = ['idle', 'alignment', 'analysis', 'review', 'recording', 'paused', 'score'] as const;
export type AlignmentActivity = typeof ALIGNMENT_ACTIVITIES[number];

export interface BinaryFilePayload {
  filePath: string;
  fileName: string;
  bytes: Uint8Array;
}

export type ScoreFilePayload = BinaryFilePayload;

export interface SavedProjectInfo {
  filePath: string;
  fileName: string;
  revision: string;
  modifiedAt: string;
  warning?: string;
}

export interface LoadedProjectPayload extends SavedProjectInfo {
  contentJson: string;
}

export interface SaveProjectRequest {
  contentJson: string;
  defaultFileName?: string;
  target?: SavedProjectInfo | null;
  saveAs?: boolean;
}

export const RECOVERY_INTERVALS = [0, 30, 60, 120, 300, 600, 900] as const;
export interface RecoveryRequest {
  projectId: string;
  title: string;
  target: SavedProjectInfo | null;
  contentJson: string;
}

export interface RecoveryCopy extends Omit<RecoveryRequest, 'contentJson'> {
  id: string;
  createdAt: string;
}

export interface ProjectList {
  recent: string[];
  interval: number;
  recoveries: RecoveryCopy[];
  warning?: string;
}

export interface Score2VideoDesktopApi {
  mediaExport: import('./export').ExportApi;
  banks: import('./banks').BankApi;
  // 打开系统文件选择器并读取选中的曲谱字节流（用户取消时返回 null）
  openScoreDialog: () => Promise<ScoreFilePayload | null>;
  openScoreOrProjectDialog: () => Promise<ScoreFilePayload | LoadedProjectPayload | null>;
  // 按路径读取曲谱文件字节流
  readFileBytes: (filePath: string) => Promise<ScoreFilePayload>;
  // 打开外部音频文件选择器并读取音频字节流
  openAudioDialog: () => Promise<BinaryFilePayload | null>;
  // 按路径读取外部音频字节流（供拖拽或工程自动重连音频）
  readAudioBytes: (filePath: string) => Promise<BinaryFilePayload>;
  findRecording: (fingerprint: string) => Promise<BinaryFilePayload | null>;
  saveProjectDialog: (params: SaveProjectRequest) => Promise<SavedProjectInfo | null>;
  openProjectDialog: (filePath?: string) => Promise<LoadedProjectPayload | null>;
  onProjectLaunch: (open: (filePath: string) => void) => () => void;
  confirmChange: (name: string) => Promise<'save' | 'discard' | 'cancel'>;
  listProjects: () => Promise<ProjectList>;
  rememberProject: (filePath: string) => Promise<void>;
  setRecoveryInterval: (seconds: number) => Promise<void>;
  writeRecovery: (request: RecoveryRequest) => Promise<void>;
  readRecovery: (copy: RecoveryCopy) => Promise<string>;
  discardRecovery: (projectId: string, throughId?: string) => Promise<void>;
  reportAlignment: (activity: AlignmentActivity, trackCount?: number) => void;
  onClose: (confirm: () => Promise<boolean>) => () => void;
  // 解析拖拽进窗口的本地 File 对象磁盘路径
  getPathForFile: (file: File) => string;
}
