export interface ScoreGeometry {
  height: number;
  band: { top: number; bottom: number } | null;
  badges: { shortName: string; yCenter: number }[];
}

// 只向导出任务传递排版器已经生成的矢量谱片。源坐标以排版时的逻辑像素为单位。
export interface ScoreChunk {
  x: number;
  y: number;
  width: number;
  height: number;
  svg: string;
}
