// 主进程与渲染进程共享的 IPC 通道名与数据结构定义

export const IPC_CHANNELS = {
  OPEN_SCORE_DIALOG: 'score2video:open-score-dialog',
  READ_FILE_BYTES: 'score2video:read-file-bytes'
} as const;

export interface ScoreFilePayload {
  filePath: string;
  fileName: string;
  bytes: Uint8Array;
}

export interface Score2VideoDesktopApi {
  // 打开系统文件选择器并读取选中的曲谱字节流（用户取消时返回 null）
  openScoreDialog: () => Promise<ScoreFilePayload | null>;
  // 直接按路径读取拖拽进窗口的曲谱文件字节流
  readFileBytes: (filePath: string) => Promise<ScoreFilePayload>;
}
