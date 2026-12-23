import { beforeAll, expect, it } from 'vitest';
import type { Match } from '@core/alignment/guide';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { makeProposal } from '@core/alignment/proposal';
import { middleGap, middlePlan } from '@core/alignment/middleFill';
import { TempoMap } from '@core/tempo/tempoMap';
import { useProjectStore } from '@renderer/store/projectStore';

beforeAll(async () => { await useProjectStore.getState().loadDemoScore(); });

const bar = (start: number, missing = false): Match => ({ start, end: start + 2, missing, gap: 0, quality: .8 });
function setup(count: number, durationSec: number) {
  const base = useProjectStore.getState().snapshot;
  const snapshot: EditableProjectSnapshot = { ...base,
    measures: Array.from({ length: count }, (_, i) => ({
      ...base.measures[0], measureIndex: i, startBeat: i * 4, durationBeats: 4 })),
    keyframes: [{ id: 'a', beat: 0, rightBpm: 140 }, { id: 'b', beat: count * 4, leftBpm: 140 }],
    externalAudio: { enabled: true, filePath: null, fileName: 'test.wav', sampleRate: 48000, durationSec,
      offsetSec: -1, clipStartSec: -1, clipEndSec: durationSec - 1, gainDb: 0, keepPreZeroAudio: false } };
  return { snapshot, range: { from: 0, to: count, protect: false } };
}

function example() {
  const { snapshot, range } = setup(32, 66);
  const rows = Array.from({ length: 32 }, (_, i) => bar(i * 2, i >= 19 && i <= 28));
  return { snapshot, range, results: { rows, pins: {} as Record<number, number> } };
}
it('19 到 30 平分为 11 段，插入 20 到 29 共十条，首尾与原匹配行不变', () => {
  const { snapshot, range, results } = example();
  results.rows[18].end = 36.7;
  const p = middlePlan(snapshot, range, results, 23, {});
  expect(p).toMatchObject({ left: 18, right: 29, start: 36, end: 58, references: 0 });
  expect(p.filled.map(r => r.start)).toEqual([38,40,42,44,46,48,50,52,54,56]);
  expect(results.rows[19].missing).toBe(true);
  expect(results.rows[18].end).toBe(36.7);
});
it('橙线指定第20小节，仅插余下九条；拟合保留非毫秒参考点与相邻匹配起点', () => {
  const { snapshot, range, results } = example();
  const p = middlePlan(snapshot, range, results, 19, {19:'39.123'});
  expect(p.references).toBe(1);
  expect(p.filled[0].start).toBe(39.123);
  expect(p.filled[1].start).toBeCloseTo(39.123+(58-39.123)/10,10);
  const rows = [...results.rows]; rows.splice(19, 10, ...p.filled);
  const next = makeProposal(snapshot,range,rows,results.pins), map = new TempoMap(next);
  for (let i=18;i<=29;i++) expect(map.beatToTimeSec(i*4)-next.externalAudio!.offsetSec).toBeCloseTo(rows[i].start,8);
});
it('局部范围、多缺口、多橙线和锁定点分段计算，其他缺口不改动', () => {
  const { snapshot, range, results } = example();
  results.pins[25]=51; results.rows[8].missing=true;
  range.from=4; range.to=31; results.rows=results.rows.slice(4,31);
  const p=middlePlan(snapshot,range,results,23,{20:'41',24:'48',7:'1'});
  expect(p.references).toBe(3);
  expect(p.filled[1].start).toBe(41); expect(p.filled[3].start).toBe(44.5);
  expect(p.filled[5].start).toBe(48); expect(p.filled[6].start).toBe(51);
  expect(results.rows[4].missing).toBe(true);
  expect(()=>middlePlan(snapshot,range,results,23,{25:'50'})).toThrow(/锁定/);
});
it('拒绝重叠、倒序、非数值、越界或不可能的节长', () => {
  const { snapshot,range,results }=example();
  for (const mark of ['NaN','36','35','66','36.001']) expect(()=>middlePlan(snapshot,range,results,19,{19:mark})).toThrow();
  expect(()=>middlePlan(snapshot,range,results,21,{20:'50',23:'49'})).toThrow();
  snapshot.externalAudio!.clipStartSec=40;
  expect(()=>middlePlan(snapshot,range,results,21,{})).toThrow();
});
it('首尾与已匹配小节不适用；停留或右侧多余录音不能被悄悄覆盖', () => {
  const { snapshot,range,results }=example();
  results.rows[0].missing=results.rows[31].missing=true;
  for (const i of [0,1,31]) expect(middleGap(results,0,i)).toBeUndefined();
  results.rows[29].gap=.2;
  expect(()=>middlePlan(snapshot,range,results,20,{})).toThrow(/右侧/);
  expect(middlePlan(snapshot,range,results,20,{}, {29:.2}).filled.at(-1)!.end).toBeCloseTo(57.8);
  snapshot.holds=[{beat:20*4+1,durationSec:2}];
  expect(()=>middlePlan(snapshot,range,results,20,{}, {29:0})).toThrow(/停留/);
});

it('固定已有受保护的小节线；不能用临时橙线覆盖，单个缺失小节也可补', () => {
  const { snapshot, range, results }=example();
  range.protect=true;
  snapshot.externalAudio!.offsetSec=0;
  snapshot.keyframes=[{id:'a',beat:0,rightBpm:120},{id:'k',beat:88,leftBpm:120,rightBpm:120},
    {id:'b',beat:128,leftBpm:120}];
  const p=middlePlan(snapshot,range,results,22,{});
  expect(p.references).toBe(1); expect(p.filled[3]).toMatchObject({start:44,reference:true});
  expect(()=>middlePlan(snapshot,range,results,22,{22:'44.100'})).toThrow(/锁定/);
  snapshot.keyframes.splice(1,0,{id:'within',beat:80.5,leftBpm:120,rightBpm:120});
  expect(()=>middlePlan(snapshot,range,results,20,{20:'40.8'})).toThrow(/保护点/);
  results.rows.forEach((r,i)=> {r.missing=i===22;});
  expect(middlePlan(snapshot,range,results,22,{}).filled).toHaveLength(1);
});
it('变拍时仍按编号等分录音时间，生成的速度关键帧反映各自实际拍数', () => {
  const {snapshot,range,results}=example();
  snapshot.measures[19].durationBeats=3; snapshot.measures[20].startBeat-=1; snapshot.measures[20].durationBeats=5;
  const p=middlePlan(snapshot,range,results,19,{});
  expect(p.filled.slice(0,3).map(r=>r.start)).toEqual([38,40,42]);
  const rows=[...results.rows]; rows.splice(19,10,...p.filled);
  const map=new TempoMap(makeProposal(snapshot,range,rows,results.pins));
  expect(map.bpmAtBeat(77)).toBeCloseTo(90,7); expect(map.bpmAtBeat(81)).toBeCloseTo(150,7);
});
