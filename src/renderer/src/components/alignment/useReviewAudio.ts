import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clickPlan } from '@core/audio/performancePlan';
import { trackMix } from '@core/audio/mixSettings';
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
  const { score, selected, range, preview, metronome } = editor;
  const draft = preview?.next ?? editor.snapshot;
  const audio = draft.externalAudio!;
  // 新顺序尚未识别时只按曲谱自身的节奏试听，不猜录音位置。
  const tempo = preview?.tempo ?? editor.draftTempo;
  const timeline = useMemo(() => reviewTimeline(preview?.rows ?? [], range.from, tempo, preview?.next?.externalAudio?.offsetSec),
    [preview, range.from, tempo]);
  // 一份节拍表供所有入口使用。听谱保留原拍位，听录音投到核对时刻，均不加入预备拍。
  const scoreClicks = useMemo(() => clickPlan({ ...draft, countInEnabled: false,
    sound: { ...draft.sound, songMode: 'audio' } }, tempo), [draft, tempo]);
  const recordingClicks = useMemo(() => timeline.recordingClicks(scoreClicks, audio.offsetSec),
    [timeline, scoreClicks, audio.offsetSec]);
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
    metronome.clear();
    progress.publish(null);
    setPlaying(undefined);
  }, [clock, progress, metronome]);
  useEffect(() => metronome.settings.subscribe((next, prev) => {
    if (next.enabled !== prev.enabled || next.db !== prev.db) clock.setAuditionClickGain(metronome.gain());
  }), [clock, metronome]);
  useEffect(() => {
    stop();
    setWarning('');
  }, [stop, draft, tempo]);
  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    clock.release();
    metronome.clear();
  }, [clock, metronome]);

  function play(mode: 'recording' | 'score', snapshot: EditableProjectSnapshot, start: number, end: number) {
    stop();
    setWarning('');
    if (end <= start) return setWarning('这段位置在录音裁剪范围外，请换一个位置。');
    session.current = { ...state, ...deriveTiming(snapshot, undefined, tempo), scoreBundle: score, snapshot };
    const clicks = mode === 'score' ? scoreClicks : recordingClicks;
    clock.start(start, end, { clicks, gain: metronome.gain() });
    setPlaying(mode);
    const tick = () => {
      const now = clock.read();
      if (now >= end) return stop();
      metronome.display(clicks, now, start);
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
    const sound = { ...draft.sound, tracks: mix, enabled: true };
    const start = tempo.beatToTimeSec(tempo.getBarStartBeat(selected));
    const end = tempo.beatToTimeSec(tempo.getBarStartBeat(selected + 1), 'start');
    play('score', { ...draft, countInEnabled: false, externalAudio: null, sound }, start, end);
  }

  function listenRecording(start: number) {
    const snapshot: EditableProjectSnapshot = { ...draft, countInEnabled: false,
      externalAudio: { ...audio, enabled: true, keepPreZeroAudio: true },
      sound: { ...draft.sound, enabled: false } };
    play('recording', snapshot, Math.max(start, bounds.start) + audio.offsetSec, bounds.end + audio.offsetSec);
  }

  function pause() {
    if (playing !== 'recording') return;
    const seconds = clock.read() - audio.offsetSec;
    cancelAnimationFrame(frame.current);
    clock.stop();
    metronome.clear();
    progress.publish({ seconds, location: timeline.locate(seconds) });
    setPlaying('paused');
  }

  return { playing, warning, timeline, progress, bounds, listenScore, listenRecording, stop, pause };
}
