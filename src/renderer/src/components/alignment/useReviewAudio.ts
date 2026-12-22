import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fillAuditionTempo } from '@core/alignment/edgeFill';
import { trackMix } from '@core/audio/mixSettings';
import { TempoMap } from '@core/tempo/tempoMap';
import { PlaybackClock } from '@renderer/audio/playbackClock';
import { deriveTiming } from '@renderer/store/projectEdits';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';
import { recordingBounds } from '@core/alignment/guide';
import { reviewTimeline, scoreLocation, type ScoreLocation } from './reviewTimeline';

type Mode = 'score' | 'recording' | 'paused';
type Frame = { seconds?: number; location?: ScoreLocation } | null;
export type ReviewAudio = ReturnType<typeof useReviewAudio>;

// 只通知需要逐帧移动的游标和读数，避免每帧重绘整列小节与谱面。
function createProgress() {
  const listeners = new Set<(frame: Frame) => void>();
  let current: Frame = null;
  return {
    read: () => current,
    publish(frame: Frame) {
      current = frame;
      for (const update of listeners) update(frame);
    },
    subscribe(update: (frame: Frame) => void) {
      listeners.add(update);
      update(current);
      return () => { listeners.delete(update); };
    }
  };
}

export function useReviewAudio(state: ProjectStoreState, editor: Editor, tracks: number[]) {
  const { score, preview, selected, results, range, fills } = editor;
  const draft = preview?.next ?? editor.snapshot;
  const audio = draft.externalAudio!;
  const tempo = useMemo(() => {
    if (preview?.tempo) return preview.tempo;
    if (fills.length) return fillAuditionTempo(draft, fills.map(step => step.plan));
    return draft === state.snapshot ? state.tempoEngine : new TempoMap(draft);
  }, [draft, preview, state, fills]);
  const timeline = useMemo(() => reviewTimeline(results!.rows, range.from, tempo, preview?.next?.externalAudio?.offsetSec),
    [results, range.from, tempo, preview]);
  const [playing, setPlaying] = useState<Mode>();
  const [warning, setWarning] = useState('');
  const session = useRef(state);
  const clock = useMemo(() => new PlaybackClock(() => session.current, setWarning), []);
  const progress = useMemo(createProgress, []);
  const frame = useRef(0);
  const bounds = recordingBounds(audio);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    clock.stop();
    progress.publish(null);
    setPlaying(undefined);
  }, [clock, progress]);
  useEffect(() => {
    stop();
    setWarning('');
  }, [stop, draft]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); clock.release(); }, [clock]);

  function play(mode: 'recording' | 'score', snapshot: EditableProjectSnapshot, start: number, end: number) {
    stop();
    setWarning('');
    if (end <= start) return setWarning('这段位置在录音裁剪范围外，请换一个位置。');
    session.current = { ...state, ...deriveTiming(snapshot, undefined, tempo), scoreBundle: score, snapshot };
    clock.start(start, end);
    setPlaying(mode);
    const tick = () => {
      const now = clock.read();
      if (now >= end) return stop();
      if (mode === 'score') progress.publish({ location: scoreLocation(tempo, now) });
      else {
        const seconds = now - audio.offsetSec;
        progress.publish({ seconds, location: timeline.locate(seconds) });
      }
      frame.current = requestAnimationFrame(tick);
    };
    tick();
  }

  function listenScore() {
    if (playing === 'score') return stop();
    // 仅在试听副本中独奏勾选的轨道，保留原绑定和增益。未绑定的轨道不会被分配默认音色。
    const mix = { ...draft.sound.tracks };
    for (const { index } of score.tracks) {
      const track = trackMix(draft.sound, index);
      mix[index] = tracks.includes(index) ? { ...track, mute: false, solo: true }
        : { ...track, binding: { mode: 'none' } };
    }
    const sound = { ...draft.sound, tracks: mix, enabled: true, songMode: 'off' as const };
    const start = tempo.beatToTimeSec(tempo.getBarStartBeat(selected));
    const end = tempo.beatToTimeSec(tempo.getBarStartBeat(selected + 1), 'start');
    play('score', { ...draft, countInEnabled: false, externalAudio: null, sound }, start, end);
  }

  function listenRecording(start: number, clicks: boolean) {
    const snapshot: EditableProjectSnapshot = { ...draft, countInEnabled: false,
      externalAudio: { ...audio, enabled: true, keepPreZeroAudio: true },
      sound: { ...draft.sound, enabled: false, songMode: clicks && preview?.next ? 'audio' : 'off' } };
    play('recording', snapshot, Math.max(start, bounds.start) + audio.offsetSec, bounds.end + audio.offsetSec);
  }

  function pause() {
    if (playing !== 'recording') return;
    const seconds = clock.read() - audio.offsetSec;
    cancelAnimationFrame(frame.current);
    clock.stop();
    progress.publish({ seconds, location: timeline.locate(seconds) });
    setPlaying('paused');
  }

  return { playing, warning, timeline, progress, bounds, listenScore, listenRecording, stop, pause };
}
