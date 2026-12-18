import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { loadAndPrepareAlphaTex, loadAndPrepareScore } from '@core/score/scoreLoader';
import { MAX_REPEAT_PASSES, unrollScore } from '@core/score/scoreUnroller';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';

function parseAlphaTex(tex: string): { score: alphaTab.model.Score; settings: alphaTab.Settings } {
  const settings = new alphaTab.Settings();
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, settings);
  const score = importer.readScore();
  return { score, settings };
}

describe('scoreUnroller 曲谱反复与跳转线性展开', () => {
  it('正确展开基础反复段并保留原谱小节号，清除残余反复标记', () => {
    const { score, settings } = parseAlphaTex(
      '\\tempo 145 . \\ro 0.6.4 1.6 3.6 0.5 | \\rc 2 2.5 3.5 0.4 2.4 | 3.4 2.4 0.4 3.5'
    );

    const result = unrollScore(score, settings);
    expect(result.sequence.map((b) => b.originalBarNumber)).toEqual([1, 2, 1, 2, 3]);
    expect(result.unrolledScore.masterBars).toHaveLength(5);

    for (const mb of result.unrolledScore.masterBars) {
      expect(mb.isRepeatStart).toBe(false);
      expect(mb.repeatCount).toBe(0);
      expect(mb.alternateEndings).toBe(0);
    }
    expect(result.unrolledScore.masterBars[2].customBarNumberText).toBe('1');
    expect(result.unrolledScore.masterBars[3].customBarNumberText).toBe('2');
  });

  it('正确展开一房子与二房子交替跳转序列', () => {
    const { score, settings } = parseAlphaTex(
      '\\ro 0.6.1 | \\ae 1 \\rc 2 2.6.1 | \\ae 2 3.6.1'
    );

    const result = unrollScore(score, settings);
    expect(result.sequence.map((b) => b.originalBarNumber)).toEqual([1, 2, 1, 3]);
  });

  it('存在超大反复次数时受 MAX_REPEAT_PASSES (16) 上限保护防止死循环', () => {
    const { score, settings } = parseAlphaTex('\\ro \\rc 99 0.6.1');

    const result = unrollScore(score, settings);
    expect(result.unrolledScore.masterBars.length).toBeLessThanOrEqual(MAX_REPEAT_PASSES);
    expect(result.unrolledScore.masterBars.length).toBe(MAX_REPEAT_PASSES);
  });

  it('能正确提取含显式速度标记的曲谱，并在缺失速度的 MusicXML 中将初始 BPM 留空待填', () => {
    const texBytes = new TextEncoder().encode('\\tempo 145 . 0.6.4 1.6 3.6 0.5 | 2.5 3.5 0.4 2.4');
    const withTempo = loadAndPrepareScore(texBytes);
    expect(withTempo.initialBpmDetected).toBe(true);
    expect(withTempo.initialBpm).toBe(145);

    const minimalMusicXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
      </attributes>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;

    const withoutTempo = loadAndPrepareScore(new TextEncoder().encode(minimalMusicXml));
    expect(withoutTempo.initialBpmDetected).toBe(false);
    expect(withoutTempo.initialBpm).toBeNull();
    expect(withoutTempo.measures).toHaveLength(1);
    expect(withoutTempo.measures[0].numerator).toBe(4);
    expect(withoutTempo.measures[0].denominator).toBe(4);
  });

  it('内置摇滚多轨示例曲谱可正常解析、展开反复并识别三轨结构', () => {
    const demo = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
    expect(demo.initialBpmDetected).toBe(true);
    expect(demo.initialBpm).toBe(136);
    expect(demo.tracks).toHaveLength(3);
    expect(demo.tracks[2].isPercussion).toBe(true);
    expect(demo.sequence.map((b) => b.originalBarNumber)).toEqual([1, 2, 3, 1, 2, 3, 4, 5, 6]);
  });

  it('展开后所有 Bar/Voice/Beat/Note ID 严格唯一、保留跨拍击勾弦引用且无头 SVG 渲染无负坐标左偏', () => {
    const demo = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
    const barIds: number[] = [];
    const voiceIds: number[] = [];
    const beatIds: number[] = [];
    const noteIds: number[] = [];

    for (const track of demo.unrolledScore.tracks) {
      for (const staff of track.staves) {
        for (const bar of staff.bars) {
          barIds.push(bar.id);
          for (const voice of bar.voices) {
            voiceIds.push(voice.id);
            for (const beat of voice.beats) {
              beatIds.push(beat.id);
              for (const note of beat.notes) {
                noteIds.push(note.id);
              }
            }
          }
        }
      }
    }

    expect(new Set(barIds).size).toBe(barIds.length);
    expect(new Set(voiceIds).size).toBe(voiceIds.length);
    expect(new Set(beatIds).size).toBe(beatIds.length);
    expect(new Set(noteIds).size).toBe(noteIds.length);

    // 验证第一遍（bar 0）与第二遍（bar 3）中 3.6{h}.8 的击勾弦指针均完整保留
    const leadStaves = demo.unrolledScore.tracks[0].staves[0];
    const pass1Note = leadStaves.bars[0].voices[0].beats[2].notes[0];
    const pass2Note = leadStaves.bars[3].voices[0].beats[2].notes[0];
    expect(pass1Note.hammerPullDestination).not.toBeNull();
    expect(pass2Note.hammerPullDestination).not.toBeNull();
    expect(pass1Note.hammerPullDestination).not.toBe(pass2Note.hammerPullDestination);

    // 无头渲染横向 SVG，确认不会因 bar.id 冲突导致第一小节跑到负 X 坐标
    const settings = new alphaTab.Settings();
    settings.core.engine = 'svg';
    settings.display.layoutMode = alphaTab.LayoutMode.Horizontal;
    const renderer = new alphaTab.rendering.ScoreRenderer(settings);
    renderer.width = 1200;
    const svgChunks: string[] = [];
    renderer.partialLayoutFinished.on((r) => renderer.renderResult(r.id));
    renderer.partialRenderFinished.on((r) => {
      if (typeof r.renderResult === 'string') {
        svgChunks.push(r.renderResult);
      }
    });
    renderer.renderScore(demo.unrolledScore, [0, 1, 2]);
    const svgOutput = svgChunks.join('\n');
    expect(svgOutput.length).toBeGreaterThan(0);
    expect(svgOutput).not.toContain('x="-');
  });
});

it('GP 等速线性标记不产生伪渐变，但保留后续真正变速的起点', () => {
  const { score, settings } = parseAlphaTex(
    '\\tempo 138 . 0.6.1 | \\tempo 138 0.6.1 | \\tempo 138 0.6.1 | \\tempo 160 0.6.1'
  );
  for (const m of score.masterBars) m.tempoAutomations[0].isLinear = true;
  const bytes = new alphaTab.exporter.Gp7Exporter().export(score, settings);
  const frames = loadAndPrepareScore(bytes).initialKeyframes;
  expect(frames.map(k => k.beat)).toEqual([0, 8, 12, 16]);
  expect(frames[0].curveToNext).toBeUndefined();
  expect(frames[1]).toMatchObject({ leftBpm: 138, rightBpm: 138 });
  expect(frames[2]).toMatchObject({ leftBpm: 160, rightBpm: 160 });
});
