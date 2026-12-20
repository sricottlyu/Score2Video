[简体中文](#简体中文) | [English](#english)

<a id="简体中文"></a>

# 第三阶段实施与验收

按[第三阶段设计](../specs/2026-12-19-phase3.md)从 3A 到 3G 实施。验收项覆盖整行才勾选。每项验证后记录证据和未覆盖条件。

## 验收清单

- [x] 3A1 第 1 至 3 版升级后计时、对轨和轨道状态不变。移动原谱后仍可打开新版，损坏文件被拒绝。
- [x] 3A2 首次保存、原地保存、另存为、取消、关闭与换谱保护、撤销星号、最近工程、拖入、异步竞争。
- [x] 3A3 模拟写入错误和外部改动，原件与上一版仍可读。自动恢复可关闭、可调，默认 60 秒保留五份，未命名工程同样恢复。验证拖动、延后、放弃和恢复原件。
- [x] 3B1 明确钢琴与缺失声明区分。轨名、缺失、无效均可手动绑定。检查吉他、贝斯、鼓及键盘，记录候选音源许可及试听结果。
- [x] 3C1 普通拍、复合拍、变拍、弱起、指定拍数、强弱音及灯、独立开关与音量、负时间、尾音。
- [x] 3D1 检查实际波形与变速落点，包含反复、跨段延音、推弦滑音、跳转、暂停、试听和播放中改速。
- [x] 3D2 录音首次导入、替换、撤销、重开、负时间与裁剪，三类声音混播，画面卡顿无累积漂移。
- [x] 3E1 内置、临时、长期、跨库音色、批量复制、目录切换、子目录、刷新、试听、元数据及异常状态。
- [x] 3E2 改名、重名、重复、替换、缺失、写入中、单项与目录重连，缓存命中及切谱释放。
- [x] 3F1 三个选项卡、快捷开关、默认与手动绑定、解除与还原、隐藏仍响、静音仍显、多轨独奏、增益归零与撤销、存档往返。
- [x] 3G1 运行单元测试、类型检查、生产构建、真实桌面启动与交互，检查长谱重算、内存及音频输出。

## 验收记录

以下检查在 Windows 开发机运行。桌面测试使用独立配置与测试文件，替代系统文件选择框的返回值，保留实际窗口、读写、解码和输出。音频测试窗口静音，测量输出节点的采样值。

| 范围 | 验证方法与观测 |
| --- | --- |
| 3A | `s2vProjectFile`、`projectStorage`、`projectLifecycle` 覆盖迁移、撤销、冲突、故障注入、并发和恢复版本。验证第 4 版内嵌曲谱损坏时拒绝打开，切换同组恢复版本时保留目标，撤销到存档点后正常关闭不会误报。用 `pnpm run test:recovery` 连续等待两次 30 秒定时写入，重载页面后恢复未命名工程、延后处理、打开原件与另存为。原件字节保持一致。 |
| 3B | 以相同摇滚示例试听两套音源。随 alphaTab 提供的 SONiVOX SF2（Apache-2.0，约 1.35 MB）更小。选用 [MuseScore General 0.2](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/)（约 39.9 MB，附[原始许可与致谢](../../../src/renderer/public/builtin/MuseScore_General_LICENSE.txt)），本次试听中吉他和鼓更容易分辨。两者的失真吉他、指弹贝斯、鼓和钢琴都测得非零输出。内置文件含 309 个音色，含 37 个鼓组。 |
| 3C–3D | `meterDisplay`、`performancePlan`、`synthEngine`、`audioQueue` 与工程测试覆盖拍点、反复、滑音和推弦事件、延音、增益、裁剪及掉帧。48 kHz 桌面实测中，改速后阻塞界面 380 毫秒，恢复刷新时播放位置与音频时钟增量相差不足 1 毫秒。跳转、取消试听与暂停后检查了波形。另用两秒参考录音验证保存重开后的双路发声，节拍声与乐器共用合成输出。 |
| 3E–3F | 真实 SF2 和 SF3、损坏文件、目录迁移及内容变化均有自动测试。在 1120 × 720 窗口完成临时添加、试听、跨库绑定、重连、复制、去重、解绑和恢复自动。在生产窗口导入只有轨名与无名称的两轨谱，均保持未绑定，单独选择、撤销和混音存档通过。 |
| 3G | 23 个测试文件中的 191 项测试通过。运行 `pnpm test --no-cache`、`pnpm run typecheck`、`pnpm run test:dev`、`pnpm run test:desktop` 和 `pnpm run test:recovery`。后两项包含生产构建。512 小节、4,096 个音符生成 12,302 个事件，分三轮改速各 50 次，单次重算平均约 1.2 至 1.6 毫秒。每轮垃圾回收后脚本的 JavaScript 堆约 30.8 MiB。 |
| 回归检查 | 更新后 23 个文件共 196 项测试通过。`W` 对轨拖动与精确输入保留秒数，`V` 调速保留拍点，验证取消和跨工具撤销重做。模拟输出时间戳、失效回退与抖动，检查暂停、跳转、播放中调整和录音重新排程。桌面窗口验证本机毫秒值重载、步进、归零和工程未修改状态。冷缓存复现首次开启合成触发开发服务重载，启动时预构建依赖后，已编辑工程保持打开，输出端有合成采样。另用 234 小节工程对轨 6 次，关闭录音后启用合成，再分三组各切换 8 轮，页面始终只加载一次。未测量耳机端声学延迟。 |

性能数据是单机抽样，内存数字仅覆盖时间图与事件测试进程。未模拟整机断电，未覆盖全部第三方音源、声卡、驱动或第三方制谱软件的变体。安装包、文件关联及离线视频导出属于第四阶段。

---

<a id="english"></a>

# Phase 3 delivery and acceptance

Follow the [phase 3 design](../specs/2026-12-19-phase3.md#english) from 3A through 3G. Check a row only after all its conditions pass. Record evidence and remaining gaps.

## Acceptance checklist

- [x] 3A1 Upgrade versions 1–3 without timing, alignment or track changes. Move the source and reopen v4. Reject corrupt data.
- [x] 3A2 First save, overwrite, save as, cancellation, close and replacement guards, undo marker, recent, drop and asynchronous races.
- [x] 3A3 Inject write errors and external changes. Verify original and backup. Check optional recovery intervals, default 60 seconds, five copies, unnamed projects, gestures, deferral, discard and original selection.
- [x] 3B1 Distinguish explicit piano from missing data. Allow manual binding for names, absent and invalid declarations. Check guitar, bass, drums and keys. Record bank licensing and listening results.
- [x] 3C1 Simple, compound and changing meters, pickups, exact counts, accents and lights, independent controls, negative time and tails.
- [x] 3D1 Check waveforms and tempo landmarks with repeats, sustained notes, bends, slides, seeking, pause, auditions and live tempo edits.
- [x] 3D2 First recording, replacement, undo, reopen, pre-zero and trims. Mix three sources and test display stalls for drift.
- [x] 3E1 Bundled, temporary and persistent banks, cross-bank voices, bulk copy, root changes, subdirectories, refresh, preview, metadata and errors.
- [x] 3E2 Renames, collisions, duplicates, replacements, missing and in-progress files, individual and folder relinking, cache hits and release.
- [x] 3F1 Three tabs, shortcuts, default and manual assignments, clear and restore, hidden but audible, muted but visible, multiple solos, gain reset, undo and save round trips.
- [x] 3G1 Run tests, type checks, production build, desktop startup and interactions. Inspect long-score recomputation, memory and audio output.

## Acceptance record

Checks ran on a Windows development machine. Desktop tests used isolated profiles and test files. They supplied native file dialog results while exercising the actual window, file operations, decoding and output. Measurements sampled output nodes in a muted test window.

| Scope | Checks and observations |
| --- | --- |
| 3A | `s2vProjectFile`, `projectStorage` and `projectLifecycle` cover migration, undo, conflicts, injected failures, concurrency and recovery versions. Corrupt v4 embedded data was rejected. Switching within a recovery group preserved the target. Clean close after undoing to the saved revision avoided a stale prompt. `pnpm run test:recovery` waited for two 30-second writes, reloaded the page, recovered an unnamed project, deferred a decision, opened the original and saved a separate copy. The original was byte-identical. |
| 3B | The same rock example was auditioned with two banks. SONiVOX SF2 from alphaTab (Apache-2.0, about 1.35 MB) is smaller. We chose [MuseScore General 0.2](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/) (about 39.9 MB, [original license and credits](../../../src/renderer/public/builtin/MuseScore_General_LICENSE.txt)). Guitar and drums were easier to distinguish in this listening comparison. Both banks produced nonzero output for distortion guitar, fingered bass, drums and piano. The bundled bank has 309 presets including 37 kits. |
| 3C–3D | `meterDisplay`, `performancePlan`, `synthEngine`, `audioQueue` and project tests cover beats, repeats, slide and bend events, sustains, levels, trims and dropped frames. At 48 kHz, blocking the interface for 380 ms after a tempo edit left less than 1 ms difference between playhead and device clock increments when frames resumed. Waveforms were checked after seeking, preview cancellation and pause. A two-second recording verified both output paths after reopening. The metronome shares the instrument output. |
| 3E–3F | Tests cover real SF2 and SF3 files, corrupt data, relocation and content changes. A 1120 × 720 desktop session exercised temporary import, preview, cross-bank binding, relinking, copying, deduplication, clearing and restoring automatic assignments. In production, a name-only track and an unnamed track both stayed unassigned. Individual assignment, undo and mix persistence passed. |
| 3G | All 191 tests in 23 files passed. Ran `pnpm test --no-cache`, `pnpm run typecheck`, `pnpm run test:dev`, `pnpm run test:desktop` and `pnpm run test:recovery`. The last two include production builds. A 512-bar score with 4,096 notes produced 12,302 events. Three batches of 50 tempo edits averaged about 1.2–1.6 ms per recomputation. The script used about 30.8 MiB of JavaScript heap after garbage collection in each batch. |
| Regression checks | All 196 tests in 23 files passed after the update. Dragging and precise entry in Alignment mode (`W`) preserve time. Tempo edits in Pointer mode (`V`) preserve the beat. Tested cancellation and undo and redo across tools. Simulated output timestamps, fallback and jitter to check pausing, seeking, live adjustments and recording rescheduling. Desktop checks covered reloading, stepping and resetting the local millisecond adjustment without dirtying the project. Reproduced a cold-cache development reload on first synthesis. Prebuilding the dependency preserved edits and produced synth samples. On a 234-measure project, aligned six barlines, disabled recording playback, enabled synthesis and toggled it eight times per batch for three batches. The page loaded once. Acoustic headphone latency was not measured. |

Measurements are machine-specific. The heap figure covers only the timing and event test process. The checks did not simulate physical power loss or exhaust all third-party banks, audio devices, drivers or score editor variants. Packaging, file association and offline video export are planned for phase 4.
