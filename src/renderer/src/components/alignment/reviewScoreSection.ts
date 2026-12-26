import { model } from '@coderline/alphatab';

// 连音或持续演奏记号会让排版器把整段合为一张图。按原谱总轨数限制每次的图形量，
// 而不跟随勾选变化，防止一切轨就重分页。短谱保留连续滚动。
export function reviewPageSize(measures: number, tracks: number) {
  if (measures <= 80 && measures * tracks <= 240) return measures;
  const limit = tracks >= 6 ? 8 : tracks >= 4 ? 12 : 24;
  return Math.min(measures, limit);
}

// 临时只读视图给 alphaTab 的公开序列化器使用。未改字段通过原型读取；不写曲谱、音符或连线。
function withFields<T extends object>(source: T, fields: Partial<T>): T {
  return Object.create(source, Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, { value }])));
}

const links = ['tieOrigin', 'tieDestination', 'slurOrigin', 'slurDestination', 'hammerPullOrigin',
  'hammerPullDestination', 'slideOrigin', 'slideTarget', 'effectSlurOrigin', 'effectSlurDestination'] as const;

// 单纯设置 display.startBar 遇到跨段的连音线/滑音时，布局器可能在范围外寻找不存在的谱表。
// 只克隆本段用于显示，段内连线保留。播放仍使用原始完整曲谱。
export function reviewScoreSection(score: model.Score, first: number, count: number): model.Score {
  const end = first + count;
  if (first === 0 && end >= score.masterBars.length) return score;
  function noteView(note: model.Note) {
    const patch: Partial<model.Note> = {};
    for (const key of links) {
      const index = note[key]?.beat.voice.bar.index;
      if (index === undefined || (index >= first && index < end)) continue;
      patch[key] = null;
      if (key === 'tieOrigin') patch.isTieDestination = false;
    }
    return Object.keys(patch).length ? withFields(note, patch) : note;
  }
  const tracks = score.tracks.map(track => withFields(track, {
    staves: track.staves.map(staff => withFields(staff, {
      bars: staff.bars.slice(first, end).map(bar => withFields(bar, {
        voices: bar.voices.map(voice => withFields(voice, {
          beats: voice.beats.map(beat => withFields(beat, { notes: beat.notes.map(noteView) }))
        }))
      }))
    }))
  }));
  const source = withFields(score, { masterBars: score.masterBars.slice(first, end), tracks, backingTrack: undefined });
  return model.JsonConverter.jsObjectToScore(model.JsonConverter.scoreToJsObject(source));
}
