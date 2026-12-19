[简体中文](#简体中文) | [English](#english)

<a id="简体中文"></a>

# 第三阶段实施与验收

按[第三阶段设计](../specs/2026-12-19-phase3.md)从 3A 到 3G 实施。验收项覆盖整行才勾选。每项验证后记录证据和未覆盖条件。

## 验收清单

- [ ] 3A1 第 1 至 3 版升级后计时、对轨和轨道状态不变。移动原谱后仍可打开新版，损坏文件被拒绝。
- [ ] 3A2 首次保存、原地保存、另存为、取消、关闭与换谱保护、撤销星号、最近工程、拖入、异步竞争。
- [ ] 3A3 模拟写入错误和外部改动，原件与上一版仍可读。自动恢复可关闭、可调，默认 60 秒保留五份，未命名工程同样恢复。验证拖动、延后、放弃和恢复原件。
- [ ] 3B1 明确钢琴与缺失声明区分。轨名、缺失、无效均可手动绑定。检查吉他、贝斯、鼓及键盘，记录候选音源许可及试听结果。
- [ ] 3C1 普通拍、复合拍、变拍、弱起、指定拍数、强弱音及灯、独立开关与音量、负时间、尾音。
- [ ] 3D1 检查实际波形与变速落点，包含反复、跨段延音、推弦滑音、跳转、暂停、试听和播放中改速。
- [ ] 3D2 录音首次导入、替换、撤销、重开、负时间与裁剪，三类声音混播，画面卡顿无累积漂移。
- [ ] 3E1 内置、临时、长期、跨库音色、批量复制、目录切换、子目录、刷新、试听、元数据及异常状态。
- [ ] 3E2 改名、重名、重复、替换、缺失、写入中、单项与目录重连，缓存命中及切谱释放。
- [ ] 3F1 三个选项卡、快捷开关、默认与手动绑定、解除与还原、隐藏仍响、静音仍显、多轨独奏、增益归零与撤销、存档往返。
- [ ] 3G1 运行单元测试、类型检查、生产构建、真实桌面启动与交互，检查长谱重算、内存及音频输出。

---

<a id="english"></a>

# Phase 3 delivery and acceptance

Follow the [phase 3 design](../specs/2026-12-19-phase3.md#english) from 3A through 3G. Check a row only after all its conditions pass. Record evidence and remaining gaps.

## Acceptance checklist

- [ ] 3A1 Upgrade versions 1–3 without timing, alignment or track changes. Move the source and reopen v4. Reject corrupt data.
- [ ] 3A2 First save, overwrite, save as, cancellation, close and replacement guards, undo marker, recent, drop and asynchronous races.
- [ ] 3A3 Inject write errors and external changes. Verify original and backup. Check optional recovery intervals, default 60 seconds, five copies, unnamed projects, gestures, deferral, discard and original selection.
- [ ] 3B1 Distinguish explicit piano from missing data. Allow manual binding for names, absent and invalid declarations. Check guitar, bass, drums and keys. Record bank licensing and listening results.
- [ ] 3C1 Simple, compound and changing meters, pickups, exact counts, accents and lights, independent controls, negative time and tails.
- [ ] 3D1 Check waveforms and tempo landmarks with repeats, sustained notes, bends, slides, seeking, pause, auditions and live tempo edits.
- [ ] 3D2 First recording, replacement, undo, reopen, pre-zero and trims. Mix three sources and test display stalls for drift.
- [ ] 3E1 Bundled, temporary and persistent banks, cross-bank voices, bulk copy, root changes, subdirectories, refresh, preview, metadata and errors.
- [ ] 3E2 Renames, collisions, duplicates, replacements, missing and in-progress files, individual and folder relinking, cache hits and release.
- [ ] 3F1 Three tabs, shortcuts, default and manual assignments, clear and restore, hidden but audible, muted but visible, multiple solos, gain reset, undo and save round trips.
- [ ] 3G1 Run tests, type checks, production build, desktop startup and interactions. Inspect long-score recomputation, memory and audio output.
