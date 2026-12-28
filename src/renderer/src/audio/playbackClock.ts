import { clickPlan, performanceEvents, voiceRoutes, type Click, type VoiceRoute } from '@core/audio/performancePlan';
import type { SoundSettings } from '@core/audio/mixSettings';
import { dbToLinearGain } from '@core/project/s2vProjectFile';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import {
  getAudioContext, scheduleAudio, stopExternalAudio, updatePlayingExternalAudioGain
} from './externalAudioPlayer';
import { canStream, SynthStream } from './synthStream';
import { outputPosition } from './outputPosition';

function routesFor({ snapshot, scoreBundle }: ProjectStoreState) {
  const routes = voiceRoutes(scoreBundle?.tracks ?? [], snapshot.sound);
  const master = dbToLinearGain(snapshot.sound.gainDb);
  for (const route of routes) route.gain *= master;
  return routes;
}

function sameVoices(a: VoiceRoute[], b: VoiceRoute[]) {
  return a.length === b.length && a.every((v, i) => v.track === b[i].track &&
    v.manual === b[i].manual && v.program === b[i].program && v.bank === b[i].bank && v.font.id === b[i].font.id);
}

interface AuditionMetronome { clicks: Click[]; gain: number }

export class PlaybackClock {
  private metronome?: AuditionMetronome;
  private origin: number | null = null;
  private position = 0;
  private displayed = 0;
  private followOutput = false;
  private end: number | null = null;
  private stream?: SynthStream;
  private ctx?: AudioContext;
  private revision = 0;

  constructor(private readonly state: () => ProjectStoreState, private readonly warn: (message: string) => void) {}

  private now() {
    return this.ctx?.currentTime ?? performance.now() / 1000;
  }

  // 排程依据引擎即将渲染的位置。界面、暂停和试听结束依据耳机正在输出的位置。
  read() {
    if (this.origin === null) return this.position;
    const output = this.ctx && this.followOutput ? outputPosition(this.ctx) : this.now();
    this.displayed = Math.max(this.displayed, output - this.origin);
    return this.displayed;
  }

  private renderPosition() {
    return this.origin === null ? this.position : Math.max(this.position, this.now() - this.origin);
  }

  start(time: number, end: number | null, metronome?: AuditionMetronome) {
    this.stop();
    this.metronome = metronome;
    this.position = this.displayed = time;
    // 没有声音时直接走时钟。一旦有声，本次播放保持同一基准，避免关掉音轨时游标前跳。
    this.followOutput = false;
    this.end = end;
    if (typeof AudioContext !== 'undefined') {
      this.ctx = getAudioContext();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    }
    this.schedule(routesFor(this.state()));
  }

  // 对轨试听只改变拍声的响度。录音独播时按需启动或释放合成，不更换录音源和时钟原点。
  setAuditionClickGain(gain: number) {
    if (!this.metronome || gain === this.metronome.gain) return;
    this.metronome = { ...this.metronome, gain };
    const state = this.state();
    const routes = routesFor(state);
    if (!this.stream || (!routes.length && !gain)) this.schedule(routes);
    else this.mix(routes, state.snapshot.sound, gain);
  }

  stop() {
    this.revision++;
    this.metronome = undefined;
    this.stream?.stop();
    stopExternalAudio();
    this.origin = null;
  }

  release() {
    this.stop();
    this.stream?.close();
    this.stream = undefined;
  }

  private recording() {
    stopExternalAudio();
    if (!this.ctx || this.origin === null) return;
    const { snapshot, audioAsset, effectiveAudioWindow } = this.state();
    const audio = snapshot.externalAudio;
    if (!audio?.enabled || !audioAsset) return;
    const currentTimeSec = this.renderPosition();
    const scheduled = scheduleAudio(this.ctx, this.origin + currentTimeSec, {
      audioBuffer: audioAsset.audioBuffer, offsetSec: audio.offsetSec, gainDb: audio.gainDb,
      effectiveWindow: effectiveAudioWindow, currentTimeSec, stopAtTimeSec: this.end
    });
    if (scheduled) this.followOutput = true;
  }

  private schedule(routes: VoiceRoute[]) {
    const { scoreBundle, snapshot, tempoEngine, renderEndSec } = this.state();
    const revision = ++this.revision;
    const start = this.renderPosition();
    const end = Math.min(this.end ?? Infinity, renderEndSec);
    const clicks = this.metronome?.clicks ?? clickPlan(snapshot, tempoEngine);
    const songGain = this.metronome?.gain ?? dbToLinearGain(snapshot.sound.songGainDb);
    // 首次播放等合成就绪再同时启动录音与时钟。播放中改速沿用原点，录音保持原速。
    const begin = (lead = 0) => {
      if (this.origin === null) {
        this.origin = this.now() + lead - start;
        this.recording();
      }
      return this.origin + start;
    };
    if (!this.ctx || !canStream(this.ctx) || !scoreBundle ||
        (!routes.length && !clicks.some(click => (click.countIn || songGain > 0) && click.time >= start && click.time < end))) {
      this.stream?.close();
      this.stream = undefined;
      begin();
      return;
    }
    this.followOutput = true;
    const stream = this.stream ??= new SynthStream(this.ctx, this.warn);
    const play = async () => {
      const events = routes.length ? performanceEvents(scoreBundle, tempoEngine) : [];
      await stream.play({
        events, routes, clicks, end, countGain: dbToLinearGain(snapshot.sound.countGainDb), songGain
      }, start, () => begin(0.015));
    };
    void play().catch(error => {
      if (revision === this.revision) this.warn(`合成播放失败 · ${String(error)}`);
    }).finally(() => {
      if (revision === this.revision) begin();
    });
  }

  // 拖动增益、静音和独奏不重排 MIDI，长音仍能自然延续。
  private mix(routes: VoiceRoute[], sound: SoundSettings, songGain = dbToLinearGain(sound.songGainDb)) {
    const gains: number[] = [];
    for (const route of routes) gains[route.track] = route.gain;
    this.stream?.update({ gains, countGain: dbToLinearGain(sound.countGainDb), songGain });
  }

  update(next: ProjectStoreState, prev: ProjectStoreState) {
    const s = next.snapshot;
    const old = prev.snapshot;
    const a = s.externalAudio;
    const b = old.externalAudio;
    const voiceChange = s.sound !== old.sound && !sameVoices(routesFor(next), routesFor(prev));
    if (!next.isPlaying) {
      if (next.scoreBundle !== prev.scoreBundle || voiceChange) this.release();
      else if (prev.isPlaying) this.stop();
      return;
    }
    if (!prev.isPlaying) return;
    if (next.currentTimeSec !== prev.currentTimeSec && s !== old) {
      this.start(next.currentTimeSec, next.auditionEndSec);
      return;
    }
    if (next.audioAsset !== prev.audioAsset || a?.offsetSec !== b?.offsetSec || a?.enabled !== b?.enabled ||
        next.effectiveAudioWindow?.startSec !== prev.effectiveAudioWindow?.startSec ||
        next.effectiveAudioWindow?.endSec !== prev.effectiveAudioWindow?.endSec) {
      this.recording();
    } else if (a && a.gainDb !== b?.gainDb) {
      updatePlayingExternalAudioGain(a.gainDb);
    }
    const sound = s.sound;
    if (!next.tempoEngine.sharesTimingWith(prev.tempoEngine) || next.renderEndSec !== prev.renderEndSec || voiceChange ||
        s.countInBars !== old.countInBars || s.countInEnabled !== old.countInEnabled ||
        sound.countPulses !== old.sound.countPulses || sound.grouped !== old.sound.grouped ||
        sound.countMode !== old.sound.countMode || sound.songMode !== old.sound.songMode) {
      this.schedule(routesFor(next));
    } else if (sound !== old.sound && this.stream) {
      this.mix(routesFor(next), sound);
    }
  }
}
