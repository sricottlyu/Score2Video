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
- [x] 3G2 未导入曲谱时打开独立节拍器，验证调节、变速、停止、退出。播放录音和合成时切入，确认工程暂停、无混音，退出后停留在切入位置。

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
| 独立节拍器 | 更新后 24 个文件共 200 项测试通过。用 44.1 和 48 千赫的采样率对照工程节拍声，强弱拍逐采样相同。模拟跳至第 5004 拍核对切灯边界。桌面测试中切入校准后只测到一路拍声，退出后测到静音，工程没有新增修改。 |

性能数据是单机抽样，内存数字仅覆盖时间图与事件测试进程。未模拟整机断电，未覆盖全部第三方音源、声卡、驱动或第三方制谱软件的变体。安装包、文件关联及离线视频导出属于第四阶段。

## 停留与自动对轨专项验收

- [x] 停留区间覆盖曲首、曲尾、渐变内、小节线、等待提示与变拍。检查进入时松键、恢复后起音、W 对轨、跨停留拖动手柄、关键帧数、等时调速、第 5 版工程往返和撤销重做。
- [x] 在内存中用示例谱合成变速多轨录音，改变音色和各轨起音。分别插入或删去开头、中间、末尾的演奏。验证首尾余量、开头少一小节、中间少两小节、末尾少三小节、第四小节重复及中间等待。插入 4.37 秒停顿时，样例估计约 4.35 秒。测试见[变速演奏对轨](../../../tests/core/alignmentPerformance.test.ts)。
- [x] 检查全曲与局部拟合、录音偏移和原始裁剪、手动锚点、受保护的关键帧与尾端、停留挤占走谱时间、静音及不可行约束。重复与跳过同步检查谱面、合成、撤销、重做和重开。
- [x] 桌面端用带 0.5 秒前奏空白的独立测试录音，核对后台分析、每小节平均速度、谱前保留、波形试听、锚点重算、局部末小节跳过、取消、应用与撤销。确认前工程保持未修改。
- [x] 本次运行 32 个文件共 270 项测试、类型检查、生产构建、开发窗口、生产窗口和两轮 30 秒自动恢复。测试窗口静音，声音验证读取输出节点。
- [x] 看谱核对更新后 32 个文件共 271 项测试通过。最小窗口验证单一编号、悬停提示、反复遍次、三小节排版、点击相邻小节、切轨、独立试听和点选锁定。截短测试录音，验证未匹配时仍能看谱试听，选点前不能锁定。核对试听不移动主游标、不修改工程。
- [x] 滚动核对更新后 33 个文件共 277 项测试通过。用 234 小节数据检查全曲标线间距及缩放中心，覆盖变速、录音偏移、漏奏、额外录音和停留边界的浮点误差。详见[核对时间映射测试](../../../tests/renderer/reviewTimeline.test.ts)。
- [x] [桌面核对测试](../../../tests/desktop/alignment.cjs)使用独立合成录音。最小窗口检查单轨高度、放大、全选、切轨、临时合奏和 72 小节草稿跳至第 47 小节。可见范围缩到 0.62 秒，分别从左沿、橙线跨屏续播。检查暂停继续、平移、捏合、全曲总览、回到跟随、主动定位、锁定重算后保留缩放、裁剪处停播及关闭时收声。手势通过事件模拟，声音检查读取输出节点。
- [x] [首尾补齐测试](../../../tests/renderer/edgeFill.test.ts)验证前 20 小节未匹配时仅跳过 5 节、两端部分缺音各 0.1 秒时保留跨界小节、变拍弱起、停留、裁剪、受保护接缝、手动锁定和曲中缺口处的试听。34 个文件共 282 项测试及类型检查通过。
- [x] 试听切轨回归：修复前，切换显示轨会停止当前曲谱试听；修复后，生产窗口在曲谱试听和录音试听期间都能切轨并测得实时音频输出。在独立配置只读打开 234 小节六轨工程：连续选轨、快速勾选 25 次、跨第 48/49 小节续播及暂停、第 220 小节跳转及前后翻段、开头补齐和撤回通过。未稳定复现整窗纯色卡死。
- [x] [中段插线单测](../../../tests/renderer/middleFill.test.ts)覆盖 19→30 插十根线、指定第 20 小节后插九根、多个橙线与受保护点、变拍和非法时长。生产窗口以确定性缺口检查双波形试算、取消、多段采用和逐步撤回，确认应用后一次撤销恢复工程。另在 228 小节真实工程的未保存副本中重复第 80–81 小节，真实识别器产生第 82–83 小节缺口，验证预览、采用、撤回与取消；重复十节导致超速的草稿被正确拒绝。
- [x] 核对参考 BPM 的数字输入和真实鼠标拖拽。按住滑块移动时采集多个中间 BPM 和总览小节线的实际横坐标，确认松手前已经更新。覆盖详细波形、无效值、草稿不变及未匹配临时橙线清除。35 个文件共 284 项测试通过，含分段内外连线和原谱不变性检查。
- [x] 生产窗口确认后台排版实际启动。延迟一次排版并连续勾选 20 次后全选，线程数不变且最终显示三轨。录音裁至 10 秒后，修改结尾参考速度为 120 拍每分钟，保留第 6 小节并跳过第 7–9 小节，验证试听、草稿撤回、定位未匹配、应用和单次撤销。
- [x] 真实长谱只读回归：在 234 个演奏小节、6 条音轨间连续切换并快速勾选，最终选择正确显示。补齐草稿将 234 节变为 231 节，试听后撤回恢复 234 节。该次运行未出现未响应；密集谱面重排时仍有短暂停顿，不代表所有设备都能流畅切换。
- [x] 交接复核通过类型检查及 36 个文件共 306 项测试。[草稿与试听测试](../../../tests/renderer/middleFill.test.ts)检查仍有缺口时的局部速度、左侧参考小节、变拍、受保护时刻与停留。[桌面回归](../../../tests/desktop/middleFill.cjs)检查按连续缺口跳转、取消试算后恢复视野、撤回后保留橙线，以及自定义 0.175 秒停留和按变速处理的回显。
- [x] [长谱翻段测试](../../../tests/desktop/reviewPages.cjs)用 144 小节草稿验证远处跳转、模拟排版失败后重试和跨段复用。常规核对保留一个排版器，临近段末时增加一个，暂停后恢复为一个，关闭后全部释放。播放翻段时保留编辑小节。
- [x] 另用 228 小节、6 轨的真实工程做隔离只读复测。连续切轨 25 次后全选，检查第 48→49、72→73、96→97、120→121 小节。改动前在首次翻段观察到约 212 毫秒的谱面滞后。改动后四次翻段在新小节采集的 149 帧均显示对应谱面，播放时检测到音频输出。跳至第 220 小节、采用开头补齐再撤回、关闭窗口均通过，原工程未写入。第 1–46 小节仍由相邻速度推算，尚未核实其真实落点。上述采样无法衡量耳机延迟。
- [x] 在隔离窗口重复打开和关闭长谱，排查后台排版器已销毁后仍存活的旧页。修复前 24 个旧页留下 24 个共享字体订阅，修复后残留订阅为 0。连续四轮回收后，节点与监听器计数保持稳定。[跨页测试](../../../tests/desktop/reviewPages.cjs)在播放中由自动选轨增加鼓轨，同时检查预排、翻页、声音输出、操作状态及旧页能否回收。
- [x] 在 228 小节、六轨工程的隔离窗口先开启保护分析第 41–80 小节，不应用就关闭。再打开并取消保护分析全曲，在第 50–60 小节附近开始播放，分两轮各加鼓轨 100 次。最终构建又在第 50–60 小节逐节起播并加鼓轨，均未出现界面进程退出。原故障现场只剩窗口和辅助进程，旧版未保留退出码，无法确认该次退出是否由内存不足引起。
- [x] [界面退出测试](../../../tests/desktop/rendererExit.cjs)在已有恢复副本时主动结束隔离窗口的界面进程，检查真实退出原因和退出码、内存采样、选轨状态、无效字段过滤及重新载入。两轮 30 秒定时恢复覆盖未命名工程、已有工程、另存为和原件不变。
- [x] [草稿测试](../../../tests/renderer/reviewDraft.test.ts)和[桌面顺序测试](../../../tests/desktop/arrangement.cjs)检查局部边界、连续再演与跳过、即时编号和听谱、手动锁定移动、录音空档选择、首尾补齐共用撤回、停止重算及还原临时橙线。在最小窗口验证主要按钮可点击。在真实工程草稿中从 228 小节再演至 231 小节，再跳过至 229 小节，手动重算后逐步撤回到 228 小节，原文件未变。类型检查及 37 个文件共 311 项测试通过。
- [x] [强弱与起音测试](../../../tests/core/alignmentDynamics.test.ts)覆盖弱奏接强奏再回弱奏、真实停奏、稀疏起音、噪声与持续音、单音、相邻锁定、相似乐句、首尾余量和末节变速。另用三种时长、两种起音密度测试五类底噪和持续声，30 组反例都未被判为连续拍点。
- [x] [顺序草稿](../../../tests/renderer/reviewDraft.test.ts)和[桌面核对](../../../tests/desktop/arrangement.cjs)验证左栏与谱面同时呈现 5 → 9 的接缝、来源编号与遍次、停止试听并定位、重算后保留标记、单项撤回及直接和间接依赖确认。覆盖跨接缝恢复、超出遍次上限及独立补齐来源。[选段测试](../../../tests/desktop/alignmentRange.cjs)仅演奏第 2–7 小节，应用后重开连续编号 1–6，工程撤销一步恢复 9 小节。
- [x] [跳过未匹配小节](../../../tests/renderer/skipMissing.test.ts)与[桌面回归](../../../tests/desktop/skipMissing.cjs)覆盖首尾和中间漏奏、部分跳过、保留录音起点、橙线、停留和受保护时刻、补齐与单独撤回。在桌面上试听时选中第 4 小节，跳过第 3–5 小节，撤回后改用底部范围跳过，再处理第二处缺口、从橙线试听、撤回较早一项并重新跳过。整个过程新增录音分析请求为零。混合选段和再演仍需重新分析。用实际工程在内存中验证跳过第 1 小节，保留其余 227 个录音起点，应用、撤销、重做及工程往返读写通过，源文件未改。
- [x] [范围与时间测试](../../../tests/renderer/alignmentRange.test.ts)覆盖 80 小节工程的前段、中段和后段，首拍保留原位置或对齐零点，录音裁剪不变，开头停留不叠加，负时间阻止应用，截取后恢复原有锁定，以及局部再演和跳过后重算的右侧时刻。最小窗口中验证一键恢复首尾、键盘与鼠标切换、显示录音和工程时间、切换时不新增分析请求。
- [x] 录音选段测试用强弱不同的相似乐句构造误配，另测真实长停顿与明确锁定。真实 228 小节工程仅演第 41–228 小节时，原候选中 28.02 秒的空档消失。188 节均有候选，第 41 小节与全曲分析同为录音 69.590 秒。保留 +0.411 秒偏移时，首拍与曲中节拍器从工程 70.001 秒开始。对齐零点时二者均从 0 秒开始。核对局部分析的前后边界、截取后重锁、保存重开和撤销重做，三个源文件校验值不变。这些数值用于比较软件行为，实际演奏时刻仍需人工核对。
- [x] 离线对照保持录音前 86 秒逐字节相同，只把后续合奏的振幅降至 7%。旧版在前段 48 小节中的漏配数由 47 降为 0，新版两次均为 0。同一份 228 小节工程从第 2 小节局部修正时，漏配数从 37 降为 0。
- [x] 在隔离的桌面窗口中对上述工程关闭保护分析全曲，仅第 1 小节未匹配。仅演奏第 2–228 小节后有 227 个候选，其中 6 个提示核对。另跳过第 6–8 小节后，第 9 小节前提示约 5.24 秒多余录音。仅演奏第 2–225 小节时，估计结束时间与原工程标记相差约 13 毫秒。复测播放中加入鼓轨、单独撤回和取消，原工程文件逐字节不变。候选数量和与已有标记的差距仅用于回归检查。
- [x] 类型检查、40 个文件的 361 项自动化测试、开发启动、生产构建、桌面对轨和故障恢复测试通过。
- [x] [对轨节拍器](../../../tests/desktop/reviewMetronome.cjs)与[试听时钟](../../../tests/renderer/auditionClock.test.ts)覆盖听谱和听录音，含从补齐处开始听录音的[快捷入口](../../../tests/desktop/alignment.cjs)。九小节中有四小节未定位时，录音只给五小节打拍，听谱仍按谱面打拍。播放中开关或调音量不重播录音或重奏长音。验证拍灯、半拍起播、等待拍、键盘、暂停继续、重算保留、关闭复位和工程隔离。类型检查、生产构建、41 个文件的 369 项测试和桌面回归通过。
- [x] [选轨鼠标和键盘回归](../../../tests/desktop/reviewTracks.cjs)通过窗口发送鼠标按下和松开事件。修复前，九小节示例在勾选生效前点击轨名即可触发界面退出。修复后，点轨名、复选框或行内空白均能切换显示，录音继续。验证连续多选、键盘进出、切换音量菜单与点击外部收起。在 228 小节、六轨的实际工程中，普通和放大布局下播放至第 51、55、59 小节时反复切换鼓轨，另测暂停换轨与续播，原件保持不变。
- [ ] 在实体触控板上核对滑动和捏合手感，用长录音及实际多轨谱检查播放时的视听同步。
- [ ] 用乐手实际录音人工标注后，分曲风核对误差、漏检及误报。重点检查重复和声、自由速度、弱起、长尾音、噪声和小节内剪辑。以上合成样例仅用作回归检查，无法证明真实录音的识别率。

## 第三阶段架构回归

- [x] 类型、未使用声明、生产构建、开发启动、生产桌面和故障恢复检查通过。44 个测试文件共 385 项。对 139 个源码文件的 351 条静态运行时依赖检查未发现环。工程格式保持第 5 版。
- [x] [音源目录](../../../tests/renderer/bankCatalog.test.ts)覆盖工程切换、过期扫描、并发读取、入库和重试。[录音时钟](../../../tests/renderer/recordingClock.test.ts)覆盖独立调音量、取消和自然结束。[暂停时的谱面](../../../tests/desktop/pausedHold.cjs)覆盖增删停留、撤销重做和同帧定位后插入关键帧。开发版连续更新游标 60 次，工具栏函数调用从 120 次降至 2 次，读数区仍为 120 次。
- [x] [分析会话](../../../tests/renderer/alignmentSession.test.ts)覆盖重采样失败、线程故障、取消和迟到结果。[桌面测试](../../../tests/desktop/alignment.cjs)锁定一处起点后故意让下一处早于它，错误被拦截，重试时无需再次传入录音。
- [x] 本机以同一份 228 小节六轨工程对照重构前后版本，交换测试顺序测两次。首次搜索从 6.54–6.64 秒降至 2.07–2.13 秒，另需约 2 秒提取录音特征。不含工程打开、音频解码和界面绘制。单次搜索的双精度浮点数组累计分配由 25.84 MB 降至 0.56 MB，该数字只统计此类数组。全曲和加锚点的结果逐项相同，320 组随机对照中 251 组结果相同、69 组报错相同。
- [x] 实际工程在锁定已有关键帧时分析第 2–228 小节，取消后两次重开并解除锁定。两次全曲从点击分析到首段谱面可用分别为 4.68 秒和 4.66 秒。播放至第 51、55、59 小节时共切换鼓轨 24 次，未观察到界面退出或无响应，录音保持输出，游标继续前进。取消后原件逐字节相同。这些数字只代表本机这份工程。

## 第四阶段导出同步

[实测记录与适用范围](2026-12-30-phase4.md)包括解码时间戳、标记误差和单机性能。

- [x] 逐帧验证停留时谱面静止、录音连续、恢复时首音与标记对齐，确认重排后的谱面、节拍及合成使用同一遍次。

- [x] 视频帧和音频采样共用工程起点，包含负时间预备拍与保留的谱前录音。视频第 `k` 帧取起点加 `k / 帧率` 秒，音频第 `n` 个采样取起点加 `n / 48000` 秒，均从零编号。离线渲染不得读取播放设备、系统延迟或本机微调。
- [x] 在长谱开头、中间、结尾及变速前后安排同一时刻的亮灯和短促拍声。按每秒 30 帧和 60 帧分别输出，重新解码成片，按实际显示和播放时间戳比对首次亮灯帧与拍声起点。目标为每处误差不超过一帧，首尾无累积漂移。检查编码器前置填充和裁剪。
- [x] 同一工程分别在微调为 0、+250 和 −100 毫秒时导出，对比解码后的各标记时间应一致。单独将录音起始偏移增加 100 毫秒，验证未被裁剪的录音标记后移 4800 个采样，谱面和节拍声保持原位。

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
- [x] 3G2 Use standalone calibration without a score. Check adjustments, tempo changes, stop and exit. Switch from simultaneous recording and synth playback and verify isolation, pause and position on exit.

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
| Standalone metronome | All 200 tests in 24 files passed after the update. Accents and weak beats matched project clicks sample for sample at 44.1 and 48 kHz. Simulated a jump to beat index 5004 to check light timing. Desktop tests observed only the calibration output during playback and silence after exit. The project remained clean. |

Measurements are machine-specific. The heap figure covers only the timing and event test process. The checks did not simulate physical power loss or exhaust all third-party banks, audio devices, drivers or score editor variants. Packaging, file association and offline video export are planned for phase 4.

## Hold and alignment acceptance

- [x] Cover holds at the beginning, end, inside ramps and on barlines, waiting pulses and meter changes. Check release on entry, attacks on resume, W alignment, dragging a handle across a hold, keyframe count, fixed-duration edits, version 5 round trips and undo/redo.
- [x] Synthesize a variable-tempo multitrack recording of the demo in memory, varying timbre and onset timing by track. Insert or remove material at the beginning, middle and end in separate cases. Check extra material at both ends, one missing opening measure, two missing middle measures, three missing final measures, a repeat of the fourth measure and an internal wait. The estimate for an inserted 4.37-second pause was about 4.35 seconds. See the [variable-tempo alignment test](../../../tests/core/alignmentPerformance.test.ts).
- [x] Check full and local fitting, offset and original trims, manual anchors, protected keyframes and end time, holds reducing available moving time, silence and infeasible constraints. Validate repeat and skip against notation, synthesis, undo, redo and reopening.
- [x] Use an independent desktop fixture with 0.5 seconds of leading silence. Verify background analysis, average tempo per measure, leading audio retention, waveform audition, anchor recalculation, skipping the last measure of a subrange, cancellation, application and undo. The document stays clean before confirmation.
- [x] This run covered 270 tests across 32 files, type checking, a production build, development and production windows and two 30-second recovery cycles. Audio was measured at the output node with test windows muted.
- [x] After adding notation review, 271 tests passed across 32 files. The minimum window size was tested for performance numbering, tooltip content, repeat passes, three-measure layout, neighboring measure selection, track switching, isolated audition and locking a chosen position. With a shortened recording, unmatched measures still showed notation and allowed audition, with locking disabled until a position was chosen. Audition preserved the project cursor and document state.
- [x] After the scrolling review update, 277 tests passed across 33 files. A 234-measure case checks full-view marker spacing and zoom anchoring. Coverage includes tempo changes, recording offset, omissions, extra audio and floating-point error at hold boundaries. See [review timing tests](../../../tests/renderer/reviewTimeline.test.ts).
- [x] The [desktop review tests](../../../tests/desktop/alignment.cjs) use an independently synthesized recording. At minimum size, check single-part height, expanded layout, selecting all, switching tracks, temporary ensemble audition and jumping to measure 47 in a 72-measure draft. With a 0.62-second view, play beyond the visible edge from both the left edge and orange marker. Check pause and resume, pan, pinch, overview navigation, returning to follow, explicit measure selection, retained zoom after reanalysis, stopping at the trim boundary and silence on close. Gestures use simulated events and audio checks read output nodes.
- [x] [Edge fill tests](../../../tests/renderer/edgeFill.test.ts) cover skipping only five of twenty unmatched leading measures, keeping measures missing 0.1 seconds at either end, changing meters, pickups, holds, trim bounds, protected seams, manual anchors and audition with internal gaps. All 282 tests across 34 files and type checking passed.
- [x] Prior to the fix, changing displayed tracks stopped the running score audition. Production review now measures live audio after changing tracks during both score and recording auditions. An isolated, read-only 234-measure, six-track project passed repeated toggles, a 25-toggle burst, playback and pause across measures 48/49, jumping to measure 220 and paging in either direction, plus leading fill and undo. The entire-window solid-color freeze was not consistently reproduced.
- [x] [Interior interpolation tests](../../../tests/renderer/middleFill.test.ts) cover ten lines between starts 19 and 30, nine after marking start 20, multiple orange or protected references, changing meters and invalid durations. A deterministic gap fixture in the production window verifies the trial overlays, cancellation, staging and undoing multiple gaps, and a single project undo after confirmation. In an unsaved draft of a real 228-measure project, repeating measures 80–81 gave the unmodified matcher a gap at 82–83: preview, staging, undo and cancel passed. A ten-measure repeat with infeasible tempo was rejected.
- [x] Checked typed BPM changes and a real mouse drag: sampled multiple BPMs and overview SVG coordinates before releasing the slider. Verified detail-waveform lines, invalid values, unchanged draft rows and clearing an unmatched temporary orange marker. All 284 tests across 35 files passed, including cross-section links, within-section links and preservation of the original score.
- [x] Verify production worker startup. Delay one layout, switch tracks twenty times and select all. The worker count stays constant and all three parts appear. Trim the recording to 10 seconds, set the final reference tempo to 120 BPM, retain measure 6 and skip measures 7–9. Verify audition, draft reversal, navigation to unmatched measures, application and single-step undo.
- [x] Read-only long-score check: repeated and rapid track changes across six parts and 234 performed measures resolved to the final selection. The edge-fill preview reduced 234 measures to 231; undo after audition restored 234. The window did not become unresponsive in this run, but dense layouts still caused short stalls. This is not a guarantee for other devices.
- [x] Handoff review passed type checking and 306 tests across 36 files. [Draft and audition tests](../../../tests/renderer/middleFill.test.ts) cover partial tempo fitting with unresolved gaps, the left reference measure, meter changes, protected times and holds. [Desktop checks](../../../tests/desktop/middleFill.cjs) cover navigation by contiguous gap, view restoration after canceling a trial, orange marks after undo, and redisplay of a custom 0.175-second hold or tempo adjustment.
- [x] [Long-score tests](../../../tests/desktop/reviewPages.cjs) use a 144-measure draft to check distant navigation, retry after an injected layout failure and reuse across a page turn. One layout worker remains active during normal review, two near the end of a section, one after pausing and none after closing. Turning a page during playback preserves the editing target.
- [x] A separate isolated, read-only run on a real 228-measure project switched tracks 25 times and then selected all six. The test checked transitions 48→49, 72→73, 96→97 and 120→121. The first transition had shown about 212 ms of visual lag before the change. Afterward, all 149 frames sampled in the four incoming measures showed the corresponding notation, and the audio output was active during playback. Jumping to measure 220, staging and undoing the opening fill and closing the window left the original project unchanged. Measures 1–46 still rely on extrapolation from the adjacent tempo. Their actual positions remain unverified. These samples cannot measure headphone latency.
- [x] Repeatedly opened and closed a long score in an isolated window and checked for pages retained after their layout workers stopped. The 24 disposed pages left 24 shared font subscriptions before the fix and zero afterward. Node and listener counts after collection stayed stable for four rounds. The [page turn test](../../../tests/desktop/reviewPages.cjs) adds drums to the automatic selection during playback and checks preloading, the page turn, audio output, activity reporting and collection of the old page.
- [x] In an isolated window with a 228-measure, six-track project, analyzed measures 41–80 with protection enabled, closed without applying and reopened to analyze the full score without protection. Starting playback near measures 50–60, added the drum part 100 times in each of two runs. On the final build, started playback separately from each of measures 50–60 and added drums. No renderer exits occurred in these runs. Only the window and helper processes remained after the original failure. The old build kept no exit code, so memory exhaustion as the cause of that exit remains unconfirmed.
- [x] The [renderer exit test](../../../tests/desktop/rendererExit.cjs) terminates the isolated window's renderer after a recovery copy exists. It checks the actual reason and exit code, memory sample, track count, rejection of invalid fields and reload. Two 30-second recovery cycles covered unnamed and saved projects, saving under another name and preserving the original.
- [x] [Draft tests](../../../tests/renderer/reviewDraft.test.ts) and [desktop order tests](../../../tests/desktop/arrangement.cjs) check local boundaries, successive repeats and skips, immediate numbering and score audition, pin movement, recording gap decisions, shared undo for edge fills, interrupted reanalysis and temporary marker restoration. Verified the main buttons are reachable at minimum window size. Repeated a passage in a real draft to go from 228 to 231 measures, skipped two to reach 229 and manually reanalyzed. Stepwise undo restored 228 measures and the original file stayed unchanged. Type checking and 311 tests across 37 files passed.
- [x] [Dynamics and onset tests](../../../tests/core/alignmentDynamics.test.ts) cover quiet–loud–quiet passages, actual breaks, sparse attacks, noise, sustained sounds, single onsets, adjacent pins, similar phrases, leading and trailing audio, and tempo changes in the last measure. Across three durations and two onset densities, five types of noise and sustained sound produced no continuous beat matches in 30 negative controls.
- [x] [Draft](../../../tests/renderer/reviewDraft.test.ts) and [desktop review](../../../tests/desktop/arrangement.cjs) checks cover the 5 → 9 seam in both the list and score, source numbers and passes, stopping audition on navigation, persistent markers after reanalysis, individual removal and confirmation for direct and indirect dependencies. Checked restoration across seams, repeat limits and retaining the origin of independent fills. [The range test](../../../tests/desktop/alignmentRange.cjs) applied measures 2–7 alone. Reopening showed consecutive numbers 1–6. One project undo restored nine measures.
- [x] [Unmatched measure tests](../../../tests/renderer/skipMissing.test.ts) and [desktop regression](../../../tests/desktop/skipMissing.cjs) cover omissions at both ends and in the middle, partial skips, recording starts, orange markers, holds, protected times, fills and individual undo. In the desktop app, skipped measures 3–5 while auditioning with measure 4 selected, undid the skip, used the range controls instead, handled the second gap, auditioned from the orange line, undid an earlier skip and skipped it again. The sequence made zero additional audio analysis requests. Mixed ranges and repeats still require reanalysis. A real project tested in memory retained all 227 recording starts after skipping measure 1. Apply, undo, redo and project round-trip checks passed with the original files unchanged.
- [x] [Range and timing tests](../../../tests/renderer/alignmentRange.test.ts) cover the beginning, middle and end of an 80-measure project, keeping the first downbeat in place or moving it to zero, preserving the trimmed audio content, avoiding duplicate opening holds, blocking negative starts, restoring locks after cropping and retaining the right boundary after local repeats or skips and reanalysis. At minimum window size, verified one-step crop reversal, keyboard and mouse switching, recording and project time readouts and no new analysis request on a placement switch.
- [x] Excerpt tests use similar phrases at different levels to reproduce a false match, with separate cases for a genuine long pause and an explicit pin. In measures 41–228 of a real 228-measure project, the previous 28.02-second gap disappeared. All 188 measures received candidates. Measure 41 matched the whole-piece result at recording second 69.590. With the +0.411-second offset retained, the first downbeat and song clicks started at project second 70.001. Aligning to zero started both at zero. Verified local boundaries, relocking after cropping, save and reopen, undo and redo. Checksums for all three source files stayed unchanged. These values compare software behavior. Actual performance times still need manual review.
- [x] An offline comparison kept the first 86 seconds of the recording byte-identical and reduced only the following ensemble to 7% amplitude. Misses in the opening 48 measures dropped from 47 to zero on the old version. The new version missed none in either run. In local correction starting at measure 2 of the same 228-measure project, misses fell from 37 to zero.
- [x] In an isolated desktop window, analyzing the complete project with protection off left only measure 1 unmatched. Playing measures 2–228 alone yielded 227 candidates, six flagged for review. Also skipping measures 6–8 exposed about 5.24 seconds of extra audio before measure 9. For measures 2–225 alone, the estimated end differed from the existing project marker by about 13 ms. Adding drums during playback, removing one edit and canceling left the original project file byte-identical. Candidate counts and differences from existing markers are regression checks only.
- [x] Type checking, 361 automated tests in 40 files, development startup, production build, desktop alignment and recovery tests passed.
- [x] [Alignment metronome](../../../tests/desktop/reviewMetronome.cjs) and [audition clock](../../../tests/renderer/auditionClock.test.ts) tests cover score and recording playback, including the [shortcut to start at a filled passage](../../../tests/desktop/alignment.cjs). With four of nine measures unlocated, recording clicks cover the other five while score clicks still follow the notation. Toggling or adjusting the level preserves recording playback and sustained notes. Verified the pulse light, mid-beat starts, hold pulses, keyboard controls, pause and resume, retention through reanalysis, reset on close and project isolation. Type checking, production build, 369 tests in 41 files and desktop regression checks passed.
- [x] [Track picker input regression](../../../tests/desktop/reviewTracks.cjs) sends mouse presses and releases through the window. Before the fix, clicking a track name in the nine-measure example could crash the renderer before the checkbox changed. Track names, checkboxes and empty space in each row now toggle the part while recording playback continues. Verified multiple selections, keyboard entry and exit, switching to the volume menu and outside dismissal. In a real 228-measure project with six tracks, toggled drums repeatedly during playback at measures 51, 55 and 59 in regular and expanded layouts. Also checked switching tracks while paused and resuming. The original files remained unchanged.
- [ ] Check scrolling and pinching on a physical touchpad and verify audiovisual sync with a long real recording and multitrack score.
- [ ] Annotate real performances and measure errors, missed detections and false positives by genre. Focus on recurring harmonies, free timing, pickups, long releases, noise and edits inside measures. Synthetic regression examples do not establish accuracy on real recordings.

## Phase 3 architecture regression checks

- [x] Type checks, unused declarations, production build, development startup, production desktop tests and crash recovery passed. All 385 tests in 44 files passed. The 351 static runtime imports across 139 source files had no cycles. The project format remains at version 5.
- [x] [Bank catalog](../../../tests/renderer/bankCatalog.test.ts) tests cover project switches, stale scans, concurrent reads, adding to the library and retries. [Recording clocks](../../../tests/renderer/recordingClock.test.ts) cover independent gain changes, cancellation and natural completion. [Paused score tests](../../../tests/desktop/pausedHold.cjs) cover hold edits, undo, redo and inserting a keyframe in the same frame as a seek. Across 60 playhead updates in the development build, toolbar calls dropped from 120 to 2 while the readout still ran 120 times.
- [x] [Analysis session tests](../../../tests/renderer/alignmentSession.test.ts) cover resampling failures, worker failures, cancellation and late replies. The [desktop test](../../../tests/desktop/alignment.cjs) pins one start and places the next one before it. Validation catches the error and a retry needs no further audio transfer.
- [x] Two local comparisons on the same 228-measure, six-track project reversed the order of the old and new builds. The first search fell from 6.54–6.64 s to 2.07–2.13 s. Recording feature extraction took about 2 s separately. These timings exclude project loading, audio decoding and UI rendering. Cumulative allocations of double-precision arrays per search fell from 25.84 MB to 0.56 MB, counting those arrays alone. Whole-score and pinned results matched exactly. Of 320 randomized comparisons, 251 returned identical results and 69 returned identical errors.
- [x] On the real project, analyze measures 2–228 with existing keyframes locked, cancel, then reopen twice with the lock off. Whole-score times from clicking Analyze to the first usable score section were 4.68 s and 4.66 s. Toggling drums 24 times during playback around measures 51, 55 and 59 produced no observed crash or hang. Audio output remained active and the playhead advanced. The original file remained byte-for-byte identical after cancellation. These numbers apply only to this project on this machine.

## Phase 4 export synchronization checks

[Verification and scope](2026-12-30-phase4.md#english) include decoded timestamps, marker offsets and local performance.

- [x] Check frame by frame that notation stays still during holds, audio continues and the first resumed attack matches the marker. Verify matching playback occurrences in notation, clicks and synthesis after reordering.

- [x] Use a common project origin for video frames and audio samples, including negative count-in time and retained pre-score recording. Evaluate zero-based frame `k` at the origin plus `k / fps` seconds and sample `n` at the origin plus `n / 48000` seconds. Exclude the playback device, reported latency and local adjustment from offline rendering.
- [x] Schedule simultaneous flashes and clicks near the beginning, middle and end of a long score and around tempo changes. Export at 30 and 60 fps, decode the files and compare the first lit frame with click onset using presentation timestamps. Target at most one frame of error at each marker with no cumulative drift. Check encoder priming and trimming.
- [x] Export the same project with adjustments of 0, +250 and −100 ms. Verify identical marker times after decoding. Separately increase recording offset by 100 ms and verify that an unclipped recording marker shifts by 4800 samples while the score and clicks stay fixed.
