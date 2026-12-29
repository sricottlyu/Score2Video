import { analyzeSound, type Features } from '@core/alignment/features';
import { matchBars } from '@core/alignment/match';
import type { MatchRequest, Match } from '@core/alignment/guide';

export type Reply = { progress: number } | { error: string; hasFeatures: boolean } | { matches: Match[] };
let features: Features | undefined;

// 每个分析会话只提取一次频谱，移动锚点和切换范围重用同一份只读特征。
self.onmessage = ({ data }: MessageEvent<{ samples?: Float32Array; request: MatchRequest }>) => {
  try {
    if (data.samples) features = analyzeSound(data.samples, x => postMessage({ progress: .5 * x }));
    if (!features) throw new Error('录音尚未就绪。');
    const matches = matchBars(features, data.request, x => postMessage({ progress: .5 + .5 * x }));
    postMessage({ matches } satisfies Reply);
  } catch (e) {
    postMessage({ error: e instanceof Error ? e.message : String(e), hasFeatures: !!features } satisfies Reply);
  }
};
