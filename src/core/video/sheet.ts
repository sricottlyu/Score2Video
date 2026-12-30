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

// 只接收排版器生成的静态图形。检查标签和属性，不将歌词中的普通 url(...) 当作引用。
export function assertScoreSvg(svg: string) {
  if (!svg.startsWith('<svg ') || !svg.endsWith('</svg>') ||
      /<(?!\/?(?:svg|path|g|text|tspan|line|rect|circle|ellipse|polygon|polyline)\b)|<[^>]*\s(?:on\w+|(?:\w+:)?href)\s*=|<[^>]*url\s*\(/i.test(svg)) {
    throw new Error('曲谱含有无法绘制的图形，请重新加载。');
  }
}
