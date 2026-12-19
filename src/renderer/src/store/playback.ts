import type { StoreApi } from 'zustand';
import { timelineMinTime, timeToTimelineX } from '@core/timeline/magneticSnap';
import { startPlaybackClock, stopExternalAudio, updatePlayingExternalAudioGain } from '@renderer/audio/externalAudioPlayer';
import type { ProjectAccess, ProjectStoreState } from './projectStore';

function centeredTimelineStart(state: ProjectStoreState, time: number): number {
  const min = timelineMinTime(state.renderStartSec, state.snapshot.externalAudio?.offsetSec);
  return Math.max(min, time - state.timelineWidthPx / (2 * state.timelinePxPerSec));
}

function revealScoreSeek(state: ProjectStoreState, time: number): number {
  const { timelineViewStartSec: start, timelinePxPerSec: scale, timelineWidthPx: width } = state;
  const x = timeToTimelineX(time, start, scale);
  // 只在游标贴边或离屏时移动，连续点击相邻音符不打断浏览。
  return x >= 24 && x <= width - 24 ? start : centeredTimelineStart(state, time);
}

type PlaybackActions = Pick<ProjectStoreState, 'togglePlay' | 'stopAndReset' | 'tickPlayback' |
  'seekToTimeSec' | 'startSegmentAudition' | 'centerTimelineOnPlayhead'>;

export function createPlayback(
  { get, set }: ProjectAccess, subscribe: StoreApi<ProjectStoreState>['subscribe']
): PlaybackActions {
  // 每次播放或跳转建立一个绝对时间原点。刷新帧只采样，掉帧不会改变播放速度。
  let readClock: (() => number) | null = null;

  function startClock(time: number, end: number | null) {
    const { snapshot, audioAsset, effectiveAudioWindow } = get();
    const audio = snapshot.externalAudio;
    readClock = startPlaybackClock({
      audioBuffer: audio?.enabled ? audioAsset?.audioBuffer ?? null : null,
      offsetSec: audio?.offsetSec ?? 0,
      gainDb: audio?.gainDb ?? 0,
      effectiveWindow: effectiveAudioWindow,
      currentTimeSec: time,
      stopAtTimeSec: end
    });
  }

  function play(time: number, end: number | null = null) {
    startClock(time, end);
    set({ currentTimeSec: time, isPlaying: true, auditionEndSec: end,
      videoPreviewSnapToken: get().videoPreviewSnapToken + 1 });
  }

  function sample(state: ProjectStoreState, pause = false) {
    const end = Math.min(state.renderEndSec, state.auditionEndSec ?? Infinity);
    const time = Math.max(state.renderStartSec, readClock?.() ?? state.currentTimeSec);
    if (pause || time >= end) {
      set({ currentTimeSec: Math.min(time, end), isPlaying: false, auditionEndSec: null });
    } else {
      set({ currentTimeSec: time });
    }
  }

  // 切谱和撤销也会停止播放。仅音源或裁剪窗口变化才需要重新排程。
  subscribe((state, prev) => {
    if (!prev.isPlaying) return;
    if (!state.isPlaying) {
      stopExternalAudio();
      readClock = null;
      return;
    }
    if (state.snapshot === prev.snapshot) return;
    const audio = state.snapshot.externalAudio;
    const old = prev.snapshot.externalAudio;
    const win = state.effectiveAudioWindow;
    const oldWin = prev.effectiveAudioWindow;
    if (state.audioAsset !== prev.audioAsset || audio?.offsetSec !== old?.offsetSec ||
        win?.startSec !== oldWin?.startSec || win?.endSec !== oldWin?.endSec ||
        state.currentTimeSec !== prev.currentTimeSec) {
      const time = Math.max(state.renderStartSec, readClock?.() ?? state.currentTimeSec);
      startClock(time, state.auditionEndSec);
      sample(state);
    } else if (audio && audio.gainDb !== old?.gainDb) {
      updatePlayingExternalAudioGain(audio.gainDb);
    }
  });

  return {
    tickPlayback: () => {
      const state = get();
      if (state.isPlaying) sample(state);
    },

    togglePlay: () => {
      const state = get();
      if (state.isPlaying) return sample(state, true);
      if (!state.scoreBundle || state.snapshot.initialBpm === null) return;
      play(state.currentTimeSec >= state.renderEndSec - 0.02 ? state.renderStartSec : state.currentTimeSec);
    },

    stopAndReset: () => {
      const state = get();
      set({ isPlaying: false, auditionEndSec: null, currentTimeSec: state.renderStartSec,
        videoPreviewSnapToken: state.videoPreviewSnapToken + 1 });
    },

    seekToTimeSec: (time, options) => {
      const state = get();
      const currentTimeSec = Math.min(state.renderEndSec, Math.max(state.renderStartSec, time));
      if (state.isPlaying) startClock(currentTimeSec, state.auditionEndSec);
      set({ currentTimeSec, ...(options?.fromScoreViewport
        ? { timelineViewStartSec: revealScoreSeek(state, currentTimeSec) }
        : { videoPreviewSnapToken: state.videoPreviewSnapToken + 1 }) });
    },

    centerTimelineOnPlayhead: () => {
      set(state => ({ timelineViewStartSec: centeredTimelineStart(state, state.currentTimeSec) }));
    },

    startSegmentAudition: id => {
      const { snapshot, tempoEngine } = get();
      const frames = snapshot.keyframes;
      const i = frames.findIndex(k => k.id === id);
      if (i < 0 || !frames[i + 1]) return;
      const win = tempoEngine.computeAuditionWindow(frames[i].beat, frames[i + 1].beat);
      play(tempoEngine.beatToTimeSec(win.startBeat), tempoEngine.beatToTimeSec(win.endBeat));
    }
  };
}
