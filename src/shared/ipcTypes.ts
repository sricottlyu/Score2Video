// 主进程与渲染进程共享的 IPC 通道名与数据结构定义

export const IPC_CHANNELS = {
  OPEN_SCORE_DIALOG: 'score2video:open-score-dialog',
  READ_FILE_BYTES: 'score2video:read-file-bytes',
  OPEN_AUDIO_DIALOG: 'score2video:open-audio-dialog',
  READ_AUDIO_BYTES: 'score2video:read-audio-bytes',
  SAVE_PROJECT_DIALOG: 'score2video:save-project-dialog',
  OPEN_PROJECT_DIALOG: 'score2video:open-project-dialog'
} as const;

export interface BinaryFilePayload {
  filePath: string;
  fileName: string;
  bytes: Uint8Array;
}

export type ScoreFilePayload = BinaryFilePayload;

export interface SavedProjectInfo {
  filePath: string;
  fileName: string;
}

export interface LoadedProjectPayload extends SavedProjectInfo {
  contentJson: string;
}

export interface Score2VideoDesktopApi {
  // 打开系统文件选择器并读取选中的曲谱字节流（用户取消时返回 null）
  openScoreDialog: () => Promise<ScoreFilePayload | null>;
  // 按路径读取曲谱文件字节流
  readFileBytes: (filePath: string) => Promise<ScoreFilePayload>;
  // 打开外部音频文件选择器并读取音频字节流
  openAudioDialog: () => Promise<BinaryFilePayload | null>;
  // 按路径读取外部音频字节流（供拖拽或工程自动重连音频）
  readAudioBytes: (filePath: string) => Promise<BinaryFilePayload>;
  // 弹出保存对话框并写入 .s2v 工程文件
  saveProjectDialog: (params: {
    contentJson: string;
    defaultFileName?: string;
  }) => Promise<SavedProjectInfo | null>;
  // 打开并读取 .s2v 工程文件内容
  openProjectDialog: () => Promise<LoadedProjectPayload | null>;
  // 解析拖拽进窗口的本地 File 对象磁盘路径
  getPathForFile: (file: File) => string;
}
