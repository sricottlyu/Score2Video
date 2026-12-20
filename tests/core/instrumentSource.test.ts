import * as alphaTab from '@coderline/alphatab';
import { strToU8, zipSync, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { loadAndPrepareAlphaTex, loadAndPrepareScore } from '@core/score/scoreLoader';
import { readInstruments } from '@core/score/instrumentSource';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';

const xml = (partName: string, program?: string) => strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><part-list><score-part id="P1">
<part-name>${partName}</part-name>
<score-instrument id="P1-I1"><instrument-name>${partName}</instrument-name></score-instrument>
<midi-instrument id="P1-I1"><midi-channel>1</midi-channel>
${program === undefined ? '<!-- <midi-program>7</midi-program> -->' : '<midi-program>' + program + '</midi-program>'}
</midi-instrument></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`);

describe('只采用原谱明确给出的乐器', () => {
  it('旋律轨的 MIDI 高位库号 1 对应音源库 1，不会误判为鼓组 128', () => {
    const { tracks } = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX).unrolledScore;
    tracks[0].playbackInfo.bank = 1 << 7;
    tracks[1].playbackInfo.bank = (2 << 7) | 3;
    expect(readInstruments(DEMO_ROCK_SCORE_TEX, tracks).map(t => t.bank)).toEqual([1, 770, 128]);
  });
  it.each([['', undefined, null], ['Bass', undefined, null], ['Bass', '1', 0], ['Bass','34',33],
    ['Lead', '0', null], ['Lead','129',null], ['Lead','10x',null]] as const)('%s 编号 %s', (name, p, result) => {
    const [track] = loadAndPrepareScore(xml(name,p)).tracks;
    expect(track.program).toBe(result);
    if (result === null) expect(track.reason).toBeTruthy();
  });
  it('压缩谱只看主文件，忽略附属文档中的音色', () => {
    const score = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="song.xml"/></rootfiles></container>'),
      'song.xml': xml('Part', '1'), 'extra.xml': xml('Other','38')
    });
    expect(loadAndPrepareScore(score).tracks[0].program).toBe(0);
  });
  it('GP6 的分块曲谱在压缩和未压缩时均能读取乐器信息', () => {
    const demo = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
    const zip = new alphaTab.exporter.Gp7Exporter().export(demo.unrolledScore, new alphaTab.Settings());
    const xml = unzipSync(zip)['Content/score.gpif'];
    const block = 4096;
    const fs = new Uint8Array(4 + (2 + Math.ceil(xml.length / block)) * block);
    fs.set(strToU8('BCFS'));
    const view = new DataView(fs.buffer, 4 + block);
    view.setUint32(0, 2, true);
    fs.set(strToU8('score.gpif'), 4 + block + 4);
    view.setUint32(140, xml.length, true);
    for (let j = 0; j * block < xml.length; ++j) view.setUint32(148 + j * 4, j + 2, true);
    fs.set(xml, 4 + 2 * block);
    // 用无回溯的三字节原文块构造压缩容器。
    const compressed = new Uint8Array(8 + Math.ceil(fs.length / 3) * 4);
    compressed.set(strToU8('BCFZ'));
    new DataView(compressed.buffer).setUint32(4, fs.length, true);
    let bit = 64;
    function put(value: number, width: number) {
      for (let j = width - 1; j >= 0; j--, bit++) compressed[bit >> 3] |= ((value >> j) & 1) << (7 - bit % 8);
    }
    for (let i = 0; i < fs.length; i += 3) {
      put(3, 3);
      for (let j = 0; j < 3; ++j) put(fs[i+j] ?? 0, 8);
    }
    for (const file of [fs, compressed]) expect(loadAndPrepareScore(file).tracks[1].program).toBe(33);
  });
  it('示例与由它导出的 GP7 保持三轨声明，缺少声明的文本谱不绑定默认吉他', () => {
    const demo = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
    const gp = new alphaTab.exporter.Gp7Exporter().export(demo.unrolledScore, new alphaTab.Settings());
    for (const bundle of [demo, loadAndPrepareScore(gp)]) {
      expect(bundle.tracks.map(t => t.program)).toEqual([30,33,0]);
      expect(bundle.tracks[2].bank).toBe(128);
    }
    expect(loadAndPrepareAlphaTex('\\track "Bass" 0.6.1').tracks[0].program).toBeNull();
  });
});
