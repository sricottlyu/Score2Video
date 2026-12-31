[简体中文](#简体中文) | [English](#english)

<a id="简体中文"></a>

# Score2Video 第四阶段设计

[总体设计](2026-12-15-score2video-design.md)与[第三阶段](2026-12-19-phase3.md)中的工程时间、滚谱、演奏和音色规则继续有效。本阶段交付 Windows 10 和 11 的 64 位离线视频与音频导出。用户可以做练习总谱、分轨伴奏或用于剪映、Premiere 和其他剪辑工具的透明谱条。此阶段不编辑实拍视频，不自动上传，不把用户素材打进软件。

## 画面与声音

- 全屏默认 1920×1080、60 帧每秒、H.264 与 AAC 的 MP4，可选 MKV、MOV、30 帧每秒、2560×1440、3840×2160、竖屏及自定义偶数尺寸。
- 透明横条默认紧凑、无声，使用 WebM · VP9 Alpha，可附 Opus，提示部分解码器会忽略透明。另可选 MOV · PNG 或 MOV · ProRes 4444，两者均可附 PCM 或 AAC。PNG 逐帧无损保存 RGBA，封装为单个 MOV 文件。已有工程沿用保存的格式。完整透明画幅默认贴底，横条高自动适配也能手设。保留原生署名与直角通栏衬底，默认不透明度 70%。棋盘格、翻谱滑条和编辑按钮只在编辑器显示。
- 按目标画布排版，窗口只缩放预览。预览、导出共用拍位、摄像机、可见轨道、谱表、颜色和图层几何。调整谱面大小、纵向位置、边距、游标粗细与颜色、高亮颜色和透明度、角标和拍灯的大小及位置。自由翻谱只改变编辑视角，拖动导出预览不改工程游标。
- 沿用工程混音，也可单独选录音、合成或无声。预备和曲中拍声可分别选择，默认跟随工程，等待提示按曲中设置。单独输出 48 kHz 立体声 WAV。独奏只影响已绑定的合成轨。禁用声音不移动画面或裁切范围。缺少所需录音或音源时提示重新关联，主动静音或无声输出不检查无关资源，未绑定音色不推测。
- 首拍固定在工程零秒。全曲范围沿用工程预备拍、谱前录音、裁剪、谱尾和合成余韵。时间范围以工程秒计，含入点不含出点，支持负时间、数字输入与时间轴拖动。小节范围按当前展开顺序，从一开始编号，包含两端小节，界面说明原谱编号。小节线使用停留恢复后的首拍。局部导出还原跨入点的延音和控制器。无额外片头、后延或时间拉伸。演奏顺序、变速、停留和录音偏移以已确认的编辑为准。

仅合成或仅录音也严格跟随工程总开关，未启用时提示先开启对应声源。多轨谱或放大后的谱面在目标高度内放不下时，预览和成片等比缩小并给出提示，禁止截断轨道和署名。

## 导出流程与实现选择

- 顶栏或 Ctrl+E 打开导出窗口，显示可定位预览、画幅、帧率、格式、画质、音频、范围、时长、体积估算和目标。参数随第六版工程保存，本机路径独立。用户确认的导出开始时冻结快照，包括未保存的已提交编辑。取消拖动、临时试听、自动对轨草稿、设备延迟与预览微调均不带入。兼容旧工程时沿用原有解析，避免额外的旧版渲染路径。
- 一次运行一个后台任务。编辑器可继续编辑，进度、剩余时间和取消入口可见。主进程负责文件选择、任务生命周期和结果，后台计算与编码隔离。只允许已知格式和选项。检查速度、范围、所需资源、写入目标及空间。只在成功后以同目录临时文件交付，覆盖须确认。取消、关闭、编码失败均需终止关联进程并回收临时文件。成功可打开文件或目录。
- 逐帧和逐采样使用相同起点加整数序号除以帧率或 48000。合成与录音用浮点混合并保护峰值。按需缓存谱片、限制缓冲，编码慢时等待写入。优先验证原生 alphaSkia 分块与现有 SVG 渲染，比较同谱排版、透明边缘、内存和吞吐。若两者字体度量不同，优先保留同一份排版坐标与字形。禁止实时录屏、整首超宽位图或先生成整条无压缩视频。
- 安装版和便携版带齐字体、音源、编码工具及许可。安装版支持双击 .s2v，已打开窗口沿用保存保护。保留用户音源目录。关于页面列出第三方许可及来源。安装或升级测试不得改动日常使用的工程和个人配置。

## 验收

[实施与验收](../plans/2026-12-30-phase4.md)记录当前覆盖范围。长短谱、变拍变速、负时间、等待和重排均须核对，30 与 60 帧成片解码后拍灯和拍声相差不超过一帧，首尾无累积漂移。预览微调为 0、+250、−100 毫秒的成片标记应相同，录音后移 100 毫秒仅改变该路 4800 个采样。以真透明背景叠到不同底色上复核。第三方应用未验收的部分应明确标出。

---

<a id="english"></a>

# Score2Video phase 4 design

The timing, scrolling, performance and instrument rules in the [original design](2026-12-15-score2video-design.md#english) and [phase 3](2026-12-19-phase3.md#english) still apply. Deliver offline video and audio export on 64-bit Windows 10 and 11. Musicians can produce practice scores, backing tracks and transparent strips for Jianying, Premiere or other editors. Editing camera footage, automatic uploads and bundling personal media are out of scope.

## Picture and sound

- Full screen defaults to 1920×1080, 60 fps and H.264 with AAC in MP4. Offer MKV, MOV, 30 fps, 2560×1440, 3840×2160, portrait and custom even sizes.
- Transparent strips default to compact, silent WebM · VP9 Alpha with optional Opus. Warn that some decoders ignore alpha. Offer MOV · PNG and MOV · ProRes 4444 with optional PCM or AAC. PNG preserves every RGBA frame losslessly in a single MOV file. Existing projects retain their saved selection. Default to bottom placement on a transparent full canvas. Support automatic and explicit strip heights. Preserve native attribution and an edge-to-edge square backdrop at 70% opacity by default. Checkerboards, navigation and editing controls stay in the editor.
- Lay out at the target canvas size and scale the preview to the window. Preview and output share beat mapping, camera, visible tracks, staves, colors and overlay geometry. Adjust score scale, vertical placement, margins, cursor thickness and color, highlight color and opacity, and badge and meter sizes and positions. Browsing affects only the editing view. Scrubbing the export preview leaves the project playhead alone.
- Use the project mix, recording only, synthesis only or silent video. Count-in and song clicks are independently selectable, following project settings by default. Wait cues follow the song setting. Provide standalone 48 kHz stereo WAV. Solo affects bound instrument tracks only. Disabling sound never moves or trims the picture. Request relinking for missing required assets, ignore unused resources for muted or silent output and never guess unbound presets.
- Beat one stays at project time zero. Full length uses the project count-in, retained early recording, trims, score end and instrument tail. Time ranges use project seconds including negative values, with inclusive entry and exclusive exit, numeric input and timeline handles. Bar ranges are one-based and inclusive in the current expanded order, with source labels. Barlines refer to the first beat after a hold. Partial renders preserve sustained notes and controller state across the cut. Add no extra lead, tail or stretching. Use committed order, tempo edits, holds and recording offset.

Synthesis-only and recording-only modes respect the project switches. Prompt to enable a disabled source first. When enlarged or multi-track notation cannot fit, scale it down uniformly in preview and output and show a notice. Never clip tracks or attribution.

## Workflow and trade-offs

- The header or Ctrl+E opens a dialog with a scrub preview, canvas, frame rate, format, quality, sound, range, duration, size estimate and destination. Save settings with version 6 projects and keep local paths separate. Freeze committed edits including unsaved work at start. Exclude canceled gestures, auditions, pending alignment drafts, device latency and preview offsets. Reuse existing readers for older files without extra legacy rendering paths.
- Allow one background job while editing, with progress, time remaining and cancellation. The main process owns file selection, job lifetime and result actions. Isolate rendering and encoding. Only accept known formats and options. Check tempo, range, assets, write target and disk space. Deliver from a sibling temporary file on success and confirm replacement. On cancellation, close or failure terminate related processes and clean up. Offer to open the file or folder.
- Derive frames and samples from a common origin plus integer index divided by fps or 48000. Mix in floating point and protect peaks. Cache tiles on demand and bound buffers by waiting for writes. Evaluate native alphaSkia chunks and the existing SVG rendering for layout, transparent edges, memory and throughput. If text metrics differ prefer a common layout and glyphs. Avoid live capture, whole-song bitmaps and uncompressed video intermediates.
- Bundle fonts, banks, encoding tools and notices in both installer and portable editions. The installer handles .s2v double-clicks, retaining unsaved work prompts in an existing window. Preserve user banks. List third-party notices and sources in About. Installation and upgrade tests must leave personal projects and profiles untouched.

## Acceptance

The [implementation and acceptance plan](../plans/2026-12-30-phase4.md#english) records coverage. Test short and long scores, meter and tempo changes, negative time, holds and rearrangements. Decoded 30 and 60 fps videos must align lights and clicks within one frame without cumulative drift. Local offsets of 0, +250 and −100 ms must produce identical markers. Moving the recording by 100 ms shifts only its markers by 4800 samples. Composite genuine alpha on different backgrounds. Identify unverified third-party compatibility.
