import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { trackMix } from '@core/audio/mixSettings';
import { voiceRoutes } from '@core/audio/performancePlan';
import { TempoMap } from '@core/tempo/tempoMap';
import { PlaybackClock } from '@renderer/audio/playbackClock';
import { deriveTiming } from '@renderer/store/projectEdits';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';

type Mode = 'score' | 'wave' | 'point';
export type ReviewAudio = ReturnType<typeof useReviewAudio>;

// 一次只有一路试听。沿用工程音色、时钟与设备补偿，独奏和谱前录音开关只作用于试听副本。
export function useReviewAudio(state: ProjectStoreState, editor: Editor, track: number) {
  const { score, preview, selected } = editor;
  const draft = preview?.next ?? editor.snapshot;
  const tempo = useMemo(() => preview?.tempo ?? (draft === state.snapshot
    ? state.tempoEngine : new TempoMap(draft)), [draft, preview, state]);
  const [playing, setPlaying] = useState<Mode>();
  const [warning, setWarning] = useState('');
  const session = useRef(state);
  const clock = useMemo(() => new PlaybackClock(() => session.current, setWarning), []);
  const frame = useRef(0);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    clock.stop();
    setPlaying(undefined);
  }, [clock]);
  useEffect(() => {
    stop();
    setWarning('');
  }, [stop, selected, track, draft]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); clock.release(); }, [clock]);

  function play(mode: Mode, snapshot: EditableProjectSnapshot, start: number, end: number,
    progress?: (t: number) => void) {
    stop();
    setWarning('');
    if (playing === mode) return;
    if (end <= start) return setWarning('这段位置在录音裁剪范围外，请换一个位置。');
    session.current = { ...state, ...deriveTiming(snapshot, undefined, tempo), scoreBundle: score, snapshot };
    clock.start(start, end);
    setPlaying(mode);
    const tick = () => {
      const now = clock.read();
      if (now >= end) return stop();
      progress?.(now);
      frame.current = requestAnimationFrame(tick);
    };
    tick();
  }

  const solo = useMemo(() => {
    const tracks = { ...draft.sound.tracks };
    for (const { index } of score.tracks) {
      const mix = trackMix(draft.sound, index);
      tracks[index] = index === track ? { ...mix, mute: false, solo: true }
        : { ...mix, binding: { mode: 'none' } };
    }
    return { ...draft.sound, tracks, enabled: true, songMode: 'off' as const };
  }, [draft.sound, score, track]);
  const bound = voiceRoutes(score.tracks, solo).length > 0;

  function listenScore() {
    const start = tempo.beatToTimeSec(tempo.getBarStartBeat(selected));
    const end = tempo.beatToTimeSec(tempo.getBarStartBeat(selected + 1), 'start');
    play('score', { ...draft, countInEnabled: false, externalAudio: null, sound: solo }, start, end);
  }

  function listenRecording(mode: 'wave' | 'point', start: number, end: number, clicks: boolean,
    progress: (seconds: number) => void) {
    const audio = draft.externalAudio!;
    const snapshot: EditableProjectSnapshot = { ...draft, countInEnabled: false,
      externalAudio: { ...audio, enabled: true, keepPreZeroAudio: true },
      sound: { ...draft.sound, enabled: false, songMode: clicks && preview?.next ? 'audio' : 'off' } };
    play(mode, snapshot, Math.max(start + audio.offsetSec, audio.clipStartSec),
      Math.min(end + audio.offsetSec, audio.clipEndSec), t => progress(t - audio.offsetSec));
  }

  return { playing, warning, bound, listenScore, listenRecording, stop };
}
