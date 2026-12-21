import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { BEZIER_PRESETS } from '@core/tempo/cubicBezier';
import type { LoadedProjectPayload, RecoveryCopy, SaveProjectRequest } from '@shared/ipcTypes';
import { decodeScore } from '@core/project/embeddedScore';
import { voiceRoutes } from '@core/audio/performancePlan';
import { trackMix } from '@core/audio/mixSettings';
import { DEMO_ROCK_SCORE_TEX } from '@renderer/sample/demoRockScore';

const get = useProjectStore.getState;
function target(name = '保存.s2v', revision = 'a') {
  return { fileName: name, filePath: '/test/' + name, revision, modifiedAt: '2026-12-20T10:10:10Z' };
}
let disk = '';
const desktop = {
  confirmChange: vi.fn(async (): Promise<'save' | 'discard' | 'cancel'> => 'discard'),
  saveProjectDialog: vi.fn(async ({ contentJson }: SaveProjectRequest) => {
    disk = contentJson;
    return target() as ReturnType<typeof target> | null;
  }),
  openProjectDialog: vi.fn(async (_file?: string) => ({ ...target(), contentJson: disk })),
  readFileBytes: vi.fn(async () => { throw new Error('文件缺失'); }),
  openScoreDialog: vi.fn(async () => null),
  openScoreOrProjectDialog: vi.fn(async (): Promise<LoadedProjectPayload | null> => null),
  getPathForFile: () => '/test/保存.s2v',
  writeRecovery: vi.fn(async () => {}),
  readRecovery: vi.fn(async () => disk),
  discardRecovery: vi.fn(async () => {}),
  rememberProject: vi.fn(async () => {}),
  listProjects: vi.fn(async () => ({ interval: 60, recent: [], recoveries: [] }))
};
beforeEach(async () => {
  disk = '';
  vi.stubGlobal('window', { score2videoApi: desktop });
  await get().loadDemoScore();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('启动页选择工程沿用正式打开流程，取消和损坏均保留旧文档，成功时可原地保存', async () => {
  get().setCountInBars(3);
  await get().saveProjectToDisk();
  const source = { ...target('原件.S2V'), contentJson: disk };
  await get().newProject();
  const blank = get().projectId;
  await get().pickMedia('scoreOrProject');
  expect(get().projectId).toBe(blank);
  expect(get().loadError).toBeNull();
  desktop.openScoreOrProjectDialog.mockResolvedValueOnce({ ...source, contentJson: 'not json' });
  await get().pickMedia('scoreOrProject');
  expect(get().projectId).toBe(blank);
  expect(get().loadError).toBeTruthy();
  desktop.openScoreOrProjectDialog.mockResolvedValueOnce(source);
  await get().pickMedia('scoreOrProject');
  expect(get().snapshot.countInBars).toBe(3);
  expect(get().isDirty).toBe(false);
  expect(get().savedProject).toEqual(target('原件.S2V'));
  expect(desktop.openProjectDialog).not.toHaveBeenCalled();
  expect(desktop.rememberProject).toHaveBeenCalledWith(source.filePath);
  get().setCountInBars(2);
  await get().saveProjectToDisk();
  expect(desktop.saveProjectDialog.mock.calls.at(-1)?.[0].target).toEqual(target('原件.S2V'));
});

it('等时调速只保存两端速度和曲线，开关不修改工程，重新打开恢复普通操作', async () => {
  get().insertKeyframe(4);
  const [a, b] = get().snapshot.keyframes;
  get().editSpeed(b.id, 'left', 'point', 160);
  get().setCurveLock(a.id, 'left');
  get().updateKeyframeTransition(a.id, 'easeIn');
  get().setSelectedKeyframeId(b.id, 'left');
  await get().saveProjectToDisk();
  const time = get().tempoEngine.beatToTimeSec(4);
  get().setDurationMode('balanced');
  expect(get().isDirty).toBe(false);
  get().editSpeed(b.id, 'left', 'balanced', 135);
  const changed = get().snapshot.keyframes;
  await get().saveProjectToDisk();
  expect(disk).not.toContain('durationMode');
  await get().openProjectFromDisk();
  expect(get().durationMode).toBeNull();
  expect(get().snapshot.keyframes).toEqual(changed);
  expect(get().snapshot.initialBpm).toBe(changed[0].rightBpm);
  expect(get().tempoEngine.beatToTimeSec(4)).toBeCloseTo(time, 10);
});

it('自动补偿后的控制点和端速一起存入工程，保留曲线固定偏好，不写入临时调速模式', async () => {
  get().insertKeyframe(4);
  const [a, b] = get().snapshot.keyframes;
  get().editSpeed(a.id, 'right', 'point', 100);
  get().editSpeed(b.id, 'left', 'point', 140);
  get().setSelectedKeyframeId(a.id);
  get().setCurveLock(a.id, 'left');
  await get().saveProjectToDisk();
  get().setDurationMode('curve');
  expect(get().isDirty).toBe(false);
  get().editSpeed(a.id, 'right', 'curve', 90);
  const frames = get().snapshot.keyframes;
  expect(frames[0].curveToNext?.custom).toBeDefined();
  await get().saveProjectToDisk();
  expect(disk).not.toContain('durationMode');
  await get().openProjectFromDisk();
  expect(get().snapshot.keyframes).toEqual(frames);
  expect(get().snapshot.initialBpm).toBe(90);
  expect(get().durationMode).toBeNull();
  expect(get().tempoEngine.beatToTimeSec(4)).toBeCloseTo(2, 11);
});

it('移动关键帧保留选择、变速设置和编号，撤销回到保存状态，重开后能在原位重新加点', async () => {
  get().insertKeyframe(4.05);
  const id = get().selectedKeyframeId!;
  const start = get().snapshot.keyframes[0].id;
  get().editSpeed(id, 'left', 'point', 160);
  get().setCurveLock(start, 'left');
  get().updateKeyframeTransition(start, 'easeOut');
  get().setSelectedKeyframeId(id, 'left');
  await get().saveProjectToDisk();
  const before = get().snapshot;
  get().moveKeyframe(id, 0);
  expect(get().snapshot).toBe(before);
  get().moveKeyframe(id, 4);
  const after = get().snapshot;
  expect(after.keyframes).toEqual(before.keyframes.map(k => k.id === id ? { ...k, beat: 4 } : k));
  expect(get().selectedKeyframeId).toBe(id);
  expect(get().selectedSide).toBe('left');
  expect(get().isDirty).toBe(true);
  get().undo();
  expect(get().snapshot).toBe(before);
  expect(get().isDirty).toBe(false);
  get().redo();
  expect(get().snapshot).toBe(after);
  await get().saveProjectToDisk();
  await get().newProject();
  await get().openProjectFromDisk();
  expect(get().snapshot.keyframes).toEqual(after.keyframes);
  get().insertKeyframe(4.05);
  expect(get().selectedKeyframeId).not.toBe(id);
  expect(get().tempoEngine.hasKeyframeAt(4)).toBe(true);
});

it('新预设和旧不对称曲线都能联动、取消、保存重开，保持终点和后续拍点', async () => {
  get().insertKeyframe(4);
  const [a, b] = get().snapshot.keyframes;
  get().editSpeed(b.id, 'left', 'point', 90);
  get().updateKeyframeTransition(a.id, 'easeBoth');
  await get().saveProjectToDisk();
  const document = JSON.parse(disk);
  for (const preset of ['easeBoth', 'easeIn'] as const) {
    if (preset === 'easeIn') {
      document.snapshot.keyframes[0].curveToNext = { preset };
      disk = JSON.stringify(document);
    }
    await get().openProjectFromDisk();
    const before = get().snapshot;
    const original = get().tempoEngine;
    expect(before.keyframes[0].curveToNext).toEqual({ preset });
    const cp = { ...BEZIER_PRESETS[preset], x2: 0.84, y2: 0.76 };
    get().beginInteractiveEdit();
    get().updateKeyframeTransition(a.id, 'customBezier', cp, false);
    expect(get().tempoEngine.beatToTimeSec(4)).toBeCloseTo(original.beatToTimeSec(4), 10);
    get().cancelInteractiveEdit();
    expect(get().snapshot).toBe(before);
    expect(get().isDirty).toBe(false);
    get().updateKeyframeTransition(a.id, 'customBezier', cp);
    const after = get().snapshot;
    expect(after.keyframes[0].curveToNext?.custom?.x1).not.toBe(cp.x1);
    expect(get().tempoEngine.beatToTimeSec(2)).not.toBeCloseTo(original.beatToTimeSec(2), 5);
    await get().saveProjectToDisk();
    await get().openProjectFromDisk();
    expect(get().snapshot.keyframes).toEqual(after.keyframes);
    for (const beat of [4, 5, original.getTotalBeats()]) {
      expect(get().tempoEngine.beatToTimeSec(beat)).toBeCloseTo(original.beatToTimeSec(beat), 10);
    }
  }
});

it('只比较提交的编辑；拖动时手动保存基线，撤销清除星号，浏览不影响工程', async () => {
  expect(get().isDirty).toBe(true);
  await get().saveProjectToDisk();
  expect(desktop.saveProjectDialog.mock.calls[0][0].target).toBeNull();
  expect(get().isDirty).toBe(false);
  get().seekToTimeSec(2);
  get().setActiveTool('barline');
  get().setTimelineViewport(2, 90);
  get().beginInteractiveEdit();
  get().updateSound({ gainDb: -3 }, false);
  expect(get().isDirty).toBe(false);
  await get().saveProjectToDisk();
  expect(JSON.parse(disk).snapshot.sound.gainDb).toBe(0);
  expect(desktop.saveProjectDialog.mock.calls[1][0].target).toEqual(target());
  get().commitInteractiveEdit();
  expect(get().isDirty).toBe(true);
  get().undo();
  expect(get().isDirty).toBe(false);
  get().redo();
  get().updateSound({ gainDb: 0 });
  expect(get().isDirty).toBe(false);
  get().setCountInBars(30);
  expect(get().snapshot.countInBars).toBe(16);
});

it('隐藏仍发声、静音仍显示，音量归零和撤销独立于显示选择', async () => {
  const routes = () => voiceRoutes(get().scoreBundle!.tracks, get().snapshot.sound);
  get().toggleTrackVisibility(0);
  expect(get().snapshot.visibleTrackIndices).not.toContain(0);
  expect(routes()[0].gain).toBe(1);
  get().updateSound({ tracks: { 1: { ...trackMix(get().snapshot.sound, 1), mute: true } } });
  expect(routes()[1].gain).toBe(0);
  expect(get().snapshot.visibleTrackIndices).toContain(1);
  get().updateSound({ gainDb: -6 });
  get().updateSound({ gainDb: 0 });
  get().undo();
  expect(get().snapshot.sound.gainDb).toBe(-6);
  await get().saveProjectToDisk();
  await get().openProjectFromDisk();
  expect(routes().map(route => route.gain)).toEqual([1, 0, 1]);
  expect(get().snapshot.visibleTrackIndices).not.toContain(0);
});

it('另存为取消或失败时路径与修改不变，成功才改用新位置', async () => {
  await get().saveProjectToDisk();
  get().setCountInBars(2);
  for (const cancelled of [true, false]) {
    if (cancelled) desktop.saveProjectDialog.mockResolvedValueOnce(null);
    else desktop.saveProjectDialog.mockRejectedValueOnce(new Error('只读'));
    await get().saveProjectToDisk(true);
    expect(get().savedProject).toEqual(target());
    expect(get().isDirty).toBe(true);
  }
  const next = target('另存.s2v');
  desktop.saveProjectDialog.mockResolvedValueOnce(next);
  await get().saveProjectToDisk(true);
  expect(get().savedProject).toEqual(next);
  await get().saveProjectToDisk();
  expect(desktop.saveProjectDialog.mock.calls.at(-1)?.[0].target).toEqual(next);
});

it('关闭、新建、示例、拖入受同一确认保护；保存失败和加载失败都保留旧编辑', async () => {
  get().setCountInBars(2);
  const before = get().snapshot;
  for (const action of [get().newProject, get().loadDemoScore, get().requestClose,
    () => get().importDroppedFile({ name: 'DROP.S2V' } as File)]) {
    desktop.confirmChange.mockResolvedValueOnce('cancel');
    await action();
    expect(get().snapshot).toBe(before);
  }
  expect(desktop.openProjectDialog).not.toHaveBeenCalled();
  desktop.confirmChange.mockResolvedValueOnce('save');
  desktop.saveProjectDialog.mockRejectedValueOnce(new Error('只读'));
  expect(await get().requestClose()).toBe(false);
  await get().openProjectFromDisk();
  expect(get().snapshot).toBe(before);
  expect(get().canUndo).toBe(true);
  expect(desktop.discardRecovery).not.toHaveBeenCalled();
  await get().newProject();
  expect(get().scoreBundle).toBeNull();
  expect(get().isDirty).toBe(false);
  expect(get().canUndo).toBe(false);
  expect(await get().requestClose()).toBe(true);
});

it('保存期间继续编辑不会误清星号；排队保存沿用前一笔成功的版本', async () => {
  let resolve!: (value: ReturnType<typeof target>) => void;
  desktop.saveProjectDialog.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const first = get().saveProjectToDisk();
  await vi.waitFor(() => expect(desktop.saveProjectDialog).toHaveBeenCalled());
  get().setCountInBars(2);
  const second = get().saveProjectToDisk();
  get().setCountInBars(3);
  expect(desktop.saveProjectDialog).toHaveBeenCalledTimes(1);
  resolve(target('排队.s2v'));
  await Promise.all([first, second]);
  expect(desktop.saveProjectDialog.mock.calls[1][0].target).toEqual(target('排队.s2v'));
  expect(JSON.parse(disk).snapshot.countInBars).toBe(2);
  expect(get().isDirty).toBe(true);
  get().undo();
  expect(get().isDirty).toBe(false);
});

it('拖入工程只用原始谱字节；旧谱丢失可取消重选，加载期间的新编辑获保留', async () => {
  const bytes = new TextEncoder().encode(DEMO_ROCK_SCORE_TEX);
  await get().loadScoreBytes(bytes, 'moved.gp', '/test/moved.gp');
  await get().saveProjectToDisk();
  const doc = JSON.parse(disk);
  expect(decodeScore(doc.scoreSource.embedded)).toEqual(bytes);
  await get().newProject();
  await get().importDroppedFile({ name: 'DROP.S2V' } as File);
  expect(desktop.openProjectDialog).toHaveBeenCalledWith('/test/保存.s2v');
  expect(desktop.readFileBytes).not.toHaveBeenCalled();
  expect(get().fileName).toBe('moved.gp');
  expect(get().isDirty).toBe(false);
  const before = get().scoreBundle;
  disk = JSON.stringify({ ...doc, version: 3 });
  await get().openProjectFromDisk();
  expect(desktop.openScoreDialog).toHaveBeenCalled();
  expect(get().scoreBundle).toBe(before);
  disk = JSON.stringify(doc);
  const opening = get().openProjectFromDisk();
  get().setCountInBars(7);
  await opening;
  expect(get().scoreBundle).toBe(before);
  expect(get().snapshot.countInBars).toBe(7);
});

it.each(['file', 'demo'])('第 4 版 %s 缺少内嵌曲谱时保留当前工程，不尝试关联或替换示例', async kind => {
  await get().saveProjectToDisk();
  get().setCountInBars(2);
  const before = get().snapshot;
  const doc = JSON.parse(disk);
  doc.scoreSource = { kind, filePath: '/old/demo.gp' };
  disk = JSON.stringify(doc);
  expect(await get().openProjectFromDisk()).toBe(false);
  expect(get().snapshot).toBe(before);
  expect(get().loadError).toContain('内嵌');
  expect(desktop.readFileBytes).not.toHaveBeenCalled();
  expect(desktop.openScoreDialog).not.toHaveBeenCalled();
});

it('自动恢复避开预览、未变化和已保存的状态，恢复旧版只清理该版本之前的副本', async () => {
  await get().writeRecovery();
  await get().writeRecovery();
  expect(desktop.writeRecovery).toHaveBeenCalledTimes(1);
  get().beginInteractiveEdit();
  get().updateSound({ gainDb: 1 }, false);
  await get().writeRecovery();
  get().commitInteractiveEdit();
  await get().writeRecovery();
  expect(desktop.writeRecovery).toHaveBeenCalledTimes(2);
  expect(get().isDirty).toBe(true);
  expect(desktop.saveProjectDialog).not.toHaveBeenCalled();
  await get().saveProjectToDisk();
  await get().writeRecovery();
  expect(desktop.writeRecovery).toHaveBeenCalledTimes(2);
  const copy: RecoveryCopy = {
    projectId: crypto.randomUUID(), title: '待恢复', id: '1797708600000', createdAt: '2026-12-19', target: target()
  };
  desktop.discardRecovery.mockClear();
  await get().recoverProject(copy);
  expect(get().isDirty).toBe(true);
  expect(desktop.discardRecovery).not.toHaveBeenCalled();
  expect(desktop.saveProjectDialog).toHaveBeenCalledTimes(1);
  await get().saveProjectToDisk();
  expect(desktop.discardRecovery).toHaveBeenCalledWith(copy.projectId, copy.id);
});

it.each(['save', 'discard'] as const)('同组从版本 2 切回 1 时选择 %s，不会删掉目标或更新版本', async choice => {
  await get().saveProjectToDisk();
  const projectId = crypto.randomUUID();
  const copies = [1, 2, 3].map(id => ({
    projectId, id: String(id), title: '待恢复', createdAt: '2026-12-19', target: target()
  }));
  const versions = new Map(copies.map(copy => {
    const doc = JSON.parse(disk);
    doc.snapshot.countInBars = Number(copy.id);
    return [copy.id, JSON.stringify(doc)];
  }));
  vi.stubGlobal('window', { score2videoApi: {
    ...desktop,
    readRecovery: async (copy: RecoveryCopy) => {
      if (!versions.has(copy.id)) throw new Error('副本已删除');
      return versions.get(copy.id);
    },
    discardRecovery: async (id: string, through?: string) => {
      if (id === projectId) for (const key of versions.keys()) if (!through || key <= through) versions.delete(key);
    }
  } });
  expect(await get().recoverProject(copies[1])).toBe(true);
  if (choice === 'save') {
    desktop.confirmChange.mockResolvedValueOnce('save');
    desktop.saveProjectDialog.mockRejectedValueOnce(new Error('写入失败'));
    expect(await get().recoverProject(copies[0])).toBe(false);
    expect(get().snapshot.countInBars).toBe(2);
    expect(versions.size).toBe(3);
  }
  desktop.confirmChange.mockResolvedValueOnce(choice);
  expect(await get().recoverProject(copies[0])).toBe(true);
  expect(get().snapshot.countInBars).toBe(1);
  expect(versions.has('1')).toBe(true);
  expect(versions.has('3')).toBe(true);
  await get().saveProjectToDisk();
  expect(versions.has('1')).toBe(false);
  expect(versions.has('3')).toBe(true);
});

it.each(['requestClose', 'newProject'] as const)('撤销回存档点后 %s 仅清除本次会话自动副本', async action => {
  await get().saveProjectToDisk();
  const { projectId } = get();
  desktop.discardRecovery.mockClear();
  get().setCountInBars(3);
  await get().writeRecovery();
  get().undo();
  expect(get().isDirty).toBe(false);
  expect(await get()[action]()).toBe(true);
  expect(desktop.confirmChange).not.toHaveBeenCalled();
  expect(desktop.discardRecovery.mock.calls).toEqual([[projectId, undefined]]);
});

it('录音只在首次导入时关闭合成，原路径变更内容后拒绝误连，目录重连保留编辑', async () => {
  class Device {
    async decodeAudioData() {
      return { numberOfChannels: 1, sampleRate: 8000, getChannelData: () => new Float32Array(32000) };
    }
  }
  vi.stubGlobal('AudioContext', Device);
  const recording = { fileName: '录音.wav', filePath: '/old/录音.wav', bytes: Uint8Array.of(1, 2) };
  const changed = { ...recording, bytes: Uint8Array.of(2, 3) };
  const findRecording = vi.fn(async () => ({ ...recording, filePath: '/new/录音.wav' }));
  vi.stubGlobal('window', { score2videoApi: {
    ...desktop, readAudioBytes: async () => changed, openAudioDialog: async () => changed, findRecording
  } });
  get().updateSound({ gainDb: -6 });
  await get().importExternalAudioBytes(recording.bytes, recording.fileName, recording.filePath, -0.5);
  expect(get().snapshot.sound).toMatchObject({ gainDb: -6, enabled: false });
  get().updateSound({ enabled: true });
  get().setExternalAudioGainDb(-2);
  get().setKeepPreZeroAudio(true);
  get().setExternalAudioTrim(-0.2, 2.1);
  const edited = get().snapshot.externalAudio!;
  expect(edited.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  await get().saveProjectToDisk();
  await get().openProjectFromDisk();
  expect(get().audioAsset).toBeNull();
  await get().reconnectRecording();
  expect(get().audioAsset).toBeNull();
  expect(get().loadError).toContain('不匹配');
  await get().reconnectRecording(true);
  expect(findRecording).toHaveBeenCalledWith(edited.fingerprint);
  expect(get().snapshot.externalAudio).toEqual({ ...edited, filePath: '/new/录音.wav' });
  expect(get().snapshot.sound.enabled).toBe(true);
  expect(get().audioAsset).not.toBeNull();
  get().undo();
  expect(get().audioAsset).toBeNull();
  get().redo();
  await get().pickMedia('audio');
  expect(get().snapshot.externalAudio).toMatchObject({ offsetSec: -0.5, clipEndSec: 2.1, gainDb: -2 });
  get().removeExternalAudio();
  await get().saveProjectToDisk();
  await get().openProjectFromDisk();
  await get().pickMedia('audio');
  expect(get().snapshot.sound.enabled).toBe(true);
});

it('直接换谱沿用当前画面，新建清空后再导入使用默认外观', async () => {
  get().applyThemePreset('darkStudio');
  get().updateSound({ gainDb: -11 });
  await get().loadDemoScore();
  expect(get().snapshot.visual.themePreset).toBe('darkStudio');
  expect(get().snapshot.sound.gainDb).toBe(0);
  await get().newProject();
  await get().loadDemoScore();
  expect(get().snapshot.visual.themePreset).toBe('lightPaper');
});

it('打开期间自动恢复落盘不会打断打开，主动保存则终止旧的打开请求', async () => {
  await get().saveProjectToDisk();
  get().setCountInBars(3);
  let read!: () => void;
  const pauseOpen = () => {
    desktop.openProjectDialog.mockImplementationOnce(() => new Promise(resolve => {
      read = () => resolve({ ...target(), contentJson: disk });
    }));
    return get().openProjectFromDisk();
  };
  const first = pauseOpen();
  await vi.waitFor(() => expect(desktop.openProjectDialog).toHaveBeenCalledTimes(1));
  await get().saveProjectToDisk();
  read();
  expect(await first).toBe(false);
  get().setCountInBars(4);
  const second = pauseOpen();
  await vi.waitFor(() => expect(desktop.openProjectDialog).toHaveBeenCalledTimes(2));
  let release!: () => void;
  desktop.writeRecovery.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const recovery = get().writeRecovery();
  read();
  await new Promise(resolve => setTimeout(resolve, 0));
  release();
  await recovery;
  expect(await second).toBe(true);
  expect(get().snapshot.countInBars).toBe(3);
});
