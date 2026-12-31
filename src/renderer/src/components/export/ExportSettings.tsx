import { AudioLines, Film, SlidersHorizontal } from 'lucide-react';
import type { ClickMode } from '@core/audio/mixSettings';
import { STRIP_FORMATS, stripPreset, type OutputSettings } from '@core/video/settings';
import { useProjectStore } from '@renderer/store/projectStore';
import { CanvasSize, VideoModeButtons } from '../CanvasControls';

const stripHints: Record<OutputSettings['stripFormat'], string> = {
  webm: '文件较小。部分剪辑软件会忽略透明通道，若显示黑底，可试用 MOV · PNG。',
  'mov-png': '无损保留谱面细节和透明度，导出为单个 MOV 文件。建议先试导几秒，确认剪辑软件能读取透明通道。',
  mov: '保留透明通道，适合后期剪辑。ProRes 文件通常较大。'
};

export function OutputKind() {
  const kind = useProjectStore(s => s.snapshot.output.kind);
  const update = useProjectStore(s => s.updateOutput);
  return <div className="segmented-control export-kind">
    <button className={kind === 'video' ? 'is-active' : ''} onClick={() => update({ kind: 'video' })}>
      <Film size={15} /> 视频
    </button>
    <button className={kind === 'wav' ? 'is-active' : ''} onClick={() => update({ kind: 'wav' })}>
      <AudioLines size={15} /> 音频
    </button>
  </div>;
}

export function VideoSettings() {
  const { output: o, visual } = useProjectStore(s => s.snapshot);
  const update = useProjectStore(s => s.updateOutput);
  const strip = visual.videoMode === 'overlayStrip' ? stripPreset(o.stripFormat) : null;
  return <section className="export-fields">
    <h3><SlidersHorizontal size={16} /> 画面与编码</h3>
    <VideoModeButtons />
    <CanvasSize />
    <div className="export-codecs">
      <label className="field-label">文件格式
        <select name="format" className="compact-select" value={strip?.id ?? o.fullFormat}
          onChange={e => update(strip ? { stripFormat: e.target.value as OutputSettings['stripFormat'] }
            : { fullFormat: e.target.value as OutputSettings['fullFormat'] })}>
          {strip ? STRIP_FORMATS.map(({ id, label }) =>
            <option key={id} value={id}>{label}</option>) : <>
            <option value="mp4">MP4 · H.264</option>
            <option value="mkv">MKV · H.264</option>
            <option value="mov">MOV · H.264</option>
          </>}
        </select>
      </label>
      <label className="field-label">帧率
        <select name="fps" className="compact-select" value={o.fps}
          onChange={e => update({ fps: e.target.value === '30' ? 30 : 60 })}>
          <option value="60">60 fps</option>
          <option value="30">30 fps</option>
        </select>
      </label>
    </div>
    {(!strip || strip.videoCodec === 'libvpx-vp9') &&
      <label className="field-label">画质
        <select name="quality" className="compact-select" value={o.quality}
          onChange={e => update({ quality: e.target.value as OutputSettings['quality'] })}>
          <option value="standard">标准 · 较小文件</option><option value="high">高 · 推荐</option>
          <option value="best">最高 · 更多细节</option>
        </select>
      </label>}
    {strip && <p className={strip.format === 'webm' ? 'export-warning' : undefined}>{stripHints[strip.id]}</p>}
  </section>;
}

function ClickChoice({ name, label, mode }: { name: 'countClick' | 'songClick'; label: string; mode: ClickMode }) {
  const value = useProjectStore(s => s.snapshot.output[name]);
  const update = useProjectStore(s => s.updateOutput);
  return <label className="field-label">{label}
    <select className="compact-select" name={name} value={value === null ? 'follow' : value ? 'on' : 'off'}
      onChange={e => update({ [name]: e.target.value === 'follow' ? null : e.target.value === 'on' })}>
      <option value="follow">跟随工程 · {mode === 'audio' || mode === 'both' ? '开' : '关'}</option>
      <option value="on">开启</option><option value="off">关闭</option>
    </select>
  </label>;
}

export function AudioSettings() {
  const { output: o, visual, sound, countInEnabled } = useProjectStore(s => s.snapshot);
  const update = useProjectStore(s => s.updateOutput);
  const wav = o.kind === 'wav';
  const strip = visual.videoMode === 'overlayStrip';
  const key = wav ? 'wavSource' : strip ? 'stripSource' : 'fullSource';
  const silent = o[key] === 'silent';
  const mov = !wav && strip && stripPreset(o.stripFormat).format === 'mov';
  return <section className="export-fields">
    <h3><AudioLines size={16} /> {wav ? 'WAV · 48 kHz · 24 位立体声' : '声音'}</h3>
    <label className="field-label">声源
      <select className="compact-select" name="source" value={o[key]} onChange={e => update({ [key]: e.target.value })}>
        <option value="mix">工程混音</option>
        <option value="recording">仅录音</option>
        <option value="synth">仅合成</option>
        {!wav && <option value="silent">无声</option>}
      </select>
    </label>
    {!silent && <>
      {mov && <label className="field-label">音频编码
        <select className="compact-select" name="movAudio" value={o.movAudio}
          onChange={e => update({ movAudio: e.target.value === 'aac' ? 'aac' : 'pcm' })}>
          <option value="pcm">PCM · 24 位</option><option value="aac">AAC · 192 kbps</option>
        </select>
      </label>}
      <div className="export-pair">
        {countInEnabled && <ClickChoice name="countClick" label="预备拍声" mode={sound.countMode} />}
        <ClickChoice name="songClick" label="曲中与停留拍声" mode={sound.songMode} />
      </div>
      {wav && <p>同一范围与视频共用起点，方便在剪辑软件中对齐。声源选择不改变首尾时长。</p>}
    </>}
  </section>;
}
