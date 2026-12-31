[简体中文](#简体中文) | [English](#english)

---

<a id="简体中文"></a>

第三阶段的工程格式、恢复与音源管理见[第三阶段设计](2026-12-19-phase3.md)。

# Score2Video 项目设计说明书

- **文档日期**：2026-12-15
- **目标平台**：Windows 10 / 11 (x64) 桌面端
- **项目定位**：面向摇滚乐队与乐手的横向滚动动态乐谱视频生成与音轨对齐桌面工具

---

## 1. 背景与核心意图

摇滚乐队（吉他、贝斯、架子鼓、键盘等）在日常扒谱练习、乐队合奏排练以及制作演奏视频（如全屏动态总谱视频，或叠加在真人演奏实拍画面下方的透明动态谱横条）时，需要将静态的制谱工程文件转化为与音频严格同步的横向连续滚动动态谱视频。

现有的通用方案存在明显痛点：
1. 直接对制谱软件实时播放进行录屏，容易受系统性能波动影响出现掉帧、音画不同步，且无法直接输出带透明通道的叠加横条视频。
2. 许多动态谱采用“游标从左走到右、到底后瞬移回左侧并整屏翻页”的模式，翻页瞬间乐手无法预读下一小节，视奏体验割裂。
3. 当使用真人实录老歌或现场录音作为伴奏音轨时，原曲速度存在呼吸波动，缺少直观的波形可视化与小节线对轨工具；而遇到渐快、渐慢段落时，缺少可微调、可局部试听的连续速度曲线编辑能力。

**Score2Video** 旨在提供一套“导入曲谱 → 筛选轨道与样式 → 编辑变速曲线与音频对轨 → 离线逐帧精确渲染导出视频”的一站式桌面解决方案。

---

## 2. 目标、非目标与反目标

### 2.1 项目目标
1. **主流摇滚与通用曲谱导入**：原生支持导入并解析 `Guitar Pro` 全系列格式（`.gp3`、`.gp4`、`.gp5`、`.gpx`、`.gp`）以及通用交换标准 `MusicXML` 格式（`.musicxml`、`.xml`、`.mxl`），涵盖吉他谱、贝斯谱、鼓谱、键盘谱与多轨乐队总谱。
2. **反复结构自动线性展开**：在将曲谱渲染为单行横向长卷前，自动按实际演奏顺序展开反复记号、跳房子（一房子/二房子等）及跳转记号（`D.C.`、`D.S.`、`Coda`、`Fine`），并在谱面上保留原谱小节号标注以便乐队排练对谱。
3. **轨道与谱表显示控制**：支持勾选需要渲染的乐器轨道；单轨支持切换“仅六线谱（或四线谱）”、“仅五线谱”或“五线谱+六线谱并排”；支持可选的屏幕最左侧常驻轨道名角标。
4. **三段式平滑游标与滚谱运动**：消除整屏翻页刷新，采用“起步段游标右移 → 巡航段游标锁死在预设比例（默认 `25%`，支持 `10% ~ 50%` 调节）而谱面平滑左移 → 收尾段谱面贴右边缘停住、游标走完末尾”的无顿挫运动机制，并提供可开关的当前小节高亮底色框。
5. **剪辑器级时间轴与连续变速编辑**：
   - 自动提取曲谱内嵌的初始 `BPM`、拍号及中途变速/变拍信息（识别失败则留空由用户填写）。
   - 时间轴支持横向平滑缩放、显示每一拍刻度与每小节分隔线，提供可手动开关的拍点/小节线磁力吸附。
   - 支持像插入关键帧一样在中途修改 `BPM` 与拍号，时间轴刻度即时重算刷新。
   - 渐快和渐慢使用独立的速度曲线轨。用户可固定两端或单侧速度，通过**三次贝塞尔曲线控制手柄**或可用预设调整形状。支持恢复预设、带一小节助跑的局部试听、撤销和重做（`Ctrl+Z` / `Ctrl+Y`）。
6. **双模式工具栏与实录音频毫秒级对轨**：
   - 支持导入外部音频（`WAV`、`MP3`、`FLAC`、`OGG`、`AAC`/`M4A`），在时间轴上渲染清晰的音频波形图，支持 `1ms` 精度的音频起始位置拖拽（包括拖入 `0` 秒前的负时间区域）与右键数值输入。
   - 提供手动开关**“保留 0 秒前音频”**（默认关闭）以及外部音频首尾两根裁剪线（**起始裁剪线**与**结束裁剪线**），被裁剪或屏蔽的音频片段在时间轴波形上置灰显示并在导出时丢弃。
   - `V` 指针用于预览和速度编辑，`W` 小节线对轨用于沿时间轴拖动小节线或右键输入时间。两种工具共用同一组速度关键帧。
7. **多形态节拍器**：独立控制“开头预备拍”（默认按开头拍号敲 1 整小节，支持自定义小节数/拍数并兼容弱起小节）与“曲中节拍器”；开启任一节拍器时，用户可独立选择呈现方式为“仅画面上方视觉指示”、“仅音频敲击声”或“画面+音频同时开启”。
8. **内置音源合成与分轨混音台**：内置开源合规的高质量摇滚基础 `SoundFont`（`.sf2` / `.sf3`）音源库，支持加载用户自定义 `.sf2` / `.sf3` 音源文件；提供合成音源总开关以及分轨音量、静音、独奏控制（可轻松导出隐去某件乐器的跟练伴奏视频）。
9. **双模式高清离线视频导出**：默认 `60fps`（可选 `30fps`），采用离线逐帧精确渲染管道编码：
   - **全屏视频模式**：默认输出 `.mp4 (H.264)`（兼容 `.mkv`、`.mov`），支持 `1080p`、`2K`、`4K` 及自定义分辨率。
   - **叠加横条模式（真透明背景）**默认输出 `.webm (VP9 Alpha)`，也可选 `.mov (PNG)` 或 `.mov (Apple ProRes 4444)`。支持调节谱条衬底的不透明度（`0%` 完全透明至 `100%` 完全不透明，默认 `70%`）以及自定义谱线、品格数字和音符颜色（内置亮色和暗色主题预设）。

### 2.2 非目标（首版明确不做）
1. **不做音符级制谱与改谱器**：不提供在软件内增删音符、修改品格数字或添加推弦记号的功能（曲谱内容本身的修改在制谱软件中完成）。
2. **不将 `.mid` / `.midi` 作为曲谱导入**：`MIDI` 缺失弦品指法与摇滚演奏技法，强行反推六线谱指法体验不可控；同样暂不直接解析 `.ptb`、`.tg` 及未导出为 `MusicXML` 的 `.mscz` 原生包。
3. **自动对轨需确认**。本机分析提供可试听的小节线候选。保留录音波形、毫秒偏移、手动对轨与锚点重算，明确确认后才写入工程。
4. **暂不考虑跨操作系统兼容**：首版仅面向 Windows 系统开发与打包测试。
5. **不挂载重型商业宿主插件（`VST3`）**：内部合成专注于轻量标准的 `SoundFont`（`.sf2` / `.sf3`）；追求重型商业音源音色的用户可直接从宿主导出音频后导入本软件对轨。

### 2.3 反目标（出现即视为设计失败）
1. **严禁整屏闪烁翻页或游标瞬移回跳**导致乐手视奏中断。
2. **严禁使用“实时播放+录屏”导出视频**导致成片卡顿掉帧或音画漂移。
3. **严禁在透明横条模式下输出伪透明（纯黑底、纯白底或绿幕底）**。
4. **严禁在常规浏览时间轴时允许误触拽动小节线**破坏已调好的全曲速度网格。
5. **严禁移除、遮挡或裁剪 `alphaTab` 开源渲染引擎规定的署名标识**。

---

## 3. 约束条件与合规要求

1. **运行环境**：Windows 10 / 11 64 位桌面环境，无需联网即可完成本地解析、预览、音频合成与视频导出。
2. **`alphaTab` 开源协议与署名约束**：`alphaTab` 采用 `MPL-2.0` 协议，对于超过 10 小节或超过 2 条渲染轨道的曲谱，引擎会在谱面第一组小节右上方绘制微小的 `♪ alphaTab.net` 署名标识。软件必须完整保留该原生标识可见，不得在渲染或裁剪阶段将其隐藏或抹除。
3. **内置资源开源合规**：随安装包分发的默认 `.sf2` / `.sf3` 音源文件及内置 `FFmpeg` 可执行程序须采用明确允许分发的开源许可协议，并在软件“关于”页面完整列出许可证与作者致谢信息。

---

## 4. 技术架构选型对比与决策

在规划阶段，我们评估了三条面向 Windows 桌面的技术实现路线：

| 维度 | 路线 A（已选定）：`Electron` + `React` / `TypeScript` + `alphaTab` + `alphaSkia` + `FFmpeg` | 路线 B：`.NET 8 (C#)` + `WPF` + `AlphaTab.Windows` + `SkiaSharp` + `NAudio` + `FFmpeg` | 路线 C：`Electron` + `React` / `TypeScript` + 独立解析层 + `VexFlow 5` + `FFmpeg` |
| :--- | :--- | :--- | :--- |
| **谱面解析与摇滚技法还原** | 原生完整支持 `.gp3`~`.gp8` 与 `MusicXML`、闷音、推弦、滑音、鼓谱及音源合成 | 与路线 A 同源（由同一套核心编译为 C#），还原度一致 | 需自行编写五代 `Guitar Pro` 格式到 `VexFlow` 的全套排版映射层，复杂摇滚记号还原风险极高 |
| **剪辑时间轴与贝塞尔曲线交互** | Web `Canvas` + `React` 组件生态极适合构建高精度缩放时间轴、波形与拉杆交互，视觉精致、代码清晰易维护 | `WPF` 原生控件需大量底层自绘代码才能达到现代非线性剪辑软件的时间轴丝滑度 | 与路线 A 相同 |
| **第三方署名与体积** | 安装包约 120MB；超过 10 小节谱面开头带 `♪ alphaTab.net` 小字署名 | 安装包较小、内存略省；同样带 `♪ alphaTab.net` 小字署名 | `MIT` 协议无任何第三方画面署名，但排版开发工作量翻 4~5 倍 |
| **离线视频导出性能** | Node 主进程调用 C++ 原生 `alphaSkia` 渲染高清透明长卷切片并经管道直传 `FFmpeg`，速度极快 | 原生多线程 `SkiaSharp` + `FFmpeg` 管道，速度极快 | 需在无头画布逐小节拼装 `VexFlow` 输出再传 `FFmpeg` |

**最终决策**：选定 **路线 A**。它以单一 `TypeScript` 语言栈兼顾了 Guitar Pro 级别的摇滚谱面还原度、现代剪辑软件级的时间轴曲线交互开发效率，以及基于原生 `Skia` + `FFmpeg` 管道的高速离线渲染能力。

---

## 5. 核心模块与详细机制设计

### 5.1 系统分层架构

```mermaid
flowchart LR
    subgraph UI["渲染进程 (React + Canvas 交互界面)"]
        P1["曲谱预览视口<br/>(60fps 实时三段式滚谱 + 视觉节拍器)"]
        P2["多轨与外观控制面板<br/>(轨道勾选 / 谱表模式 / 透明横条配色)"]
        P3["非线性时间轴工作区<br/>(工具切换 V/W / 波形图 / 磁吸拍点 / 贝塞尔速度曲线)"]
    end

    subgraph Core["核心领域模型 (TypeScript 纯逻辑层)"]
        M1["曲谱展开器<br/>展开反复与跳转并记录原谱小节号"]
        M2["统一速度映射表<br/>双侧速度关键帧 + 三次贝塞尔积分 + 小节线对轨"]
        M3["空间映射表<br/>拍点位置 s ↔ 谱面精确像素坐标 X(s)"]
        M4["命令历史栈<br/>时间轴、速度曲线、对轨与偏移全操作可逆"]
    end

    subgraph Engine["主进程离线渲染与音频管线 (Node.js + 原生模块)"]
        E1["离线混音器<br/>(SoundFont 变速重算合成 + 节拍器采样 + 外部音频毫秒混音)"]
        E2["高清谱面分块光栅化<br/>(@coderline/alphaskia 原生 RGBA 透明长卷切片)"]
        E3["逐帧合成与编码管道<br/>(60fps 视口裁切叠加 → FFmpeg MP4 / WebM / MOV（PNG 或 ProRes 4444）)"]
    end

    UI <--> Core
    Core --> Engine
```

### 5.2 曲谱导入与反复线性展开机制
1. **文件加载**：通过 `alphaTab.importer.ScoreLoader` 读取字节流，统一解析为内存中的 `Score` 数据结构；自动提取初始 `BPM`、每小节拍号、小节速度自动化标记（含曲谱内嵌的渐快/渐慢标记）填入初始速度映射表（若无速度标记则置空提示用户输入）。
2. **反复结构展开（构建者工程决策）**：
   - 由于 `alphaTab` 默认横向布局只绘制纸面小节（遇到反复记号时游标会回跳），我们在交给渲染器前对内存 `Score` 模型执行**线性展开变换**：按 `MasterBars` 的反复起止、反复次数、跳房子掩码及 `D.C.` / `D.S.` / `Coda` / `Fine` 标记生成按真实演奏顺序排列的扁平小节序列，清除反复竖线标记，并将原谱对应的小节编号写入每小节的显示序号注解中。为防止异常损坏曲谱造成死循环，单处反复上限保护设为 `16` 次。
3. **轨道与谱表过滤**：每个轨道可独立开关渲染；每条轨道内部可独立控制 `showTablature`（六线谱/贝斯四线谱）与 `showStandardNotation`（五线谱）（鼓轨默认展示标准五线鼓谱，键盘轨默认展示五线谱大谱表）。

### 5.3 统一时间坐标系与速度映射表数学模型
1. **以“展开后第 1 小节第 1 拍”为内部时间零点（构建者工程决策）**：
   - 定义内部音乐时间轴零点 $t_{\text{music}} = 0.000\text{s}$ 永远锚定在展开后的第 1 小节第 1 拍起始处（拍位置 $s = 0$）。
   - 用户调整的外部音频起始偏移量 $\Delta t_{\text{audio}}$ 相对于该零点存储。
   - 当开启开头预备拍（时长为 $T_{\text{pre}}$）时，预备拍占据区间 $[-T_{\text{pre}}, 0)$，最终导出视频的时间轴为 $t_{\text{video}} = t_{\text{music}} + T_{\text{pre}}$。**这一设计保证了用户在对齐整首外部音频后，随时开关或修改预备拍小节数，绝不会导致已对准的外部音频与曲谱错位。**
   - 若曲谱第 1 小节为弱起小节（不完全小节），预备拍仍按完整拍号敲满设定的整小节数，紧接着无缝进入弱起小节的实际拍数（亦支持用户手动指定预备拍总拍数覆盖默认行为）。
2. **速度关键帧与分段计时**
   - 位置 $s_i$ 以四分音符拍为单位。每帧的左速度 $L_i$ 和右速度 $R_i$ 独立。第一帧只有右速度，末帧只有左速度。同一帧左右速度不同时，速度在该拍点突变。
   - 一段从 $R_i$ 连接到 $L_{i+1}$。两端相等时按匀速处理，保留该段的曲线设置。两端不同时恢复所选预设或自定义曲线，首次默认线性。小图和时间轴的横轴都表示经过的时间，纵轴都表示速度。渐慢时两图均向右下方倾斜。
   - 调整变速曲线时保持本段起止时刻和相邻段不变。两处视图共用同一组控制点。切换固定模式只修改本段设置，沿用原计时，支持撤销和重做。每段随工程保存，切分后两段独立继承。新段和未记录模式的旧段默认固定两端。手动改速、转匀速和对轨仍按各自规则重算时长。
   - **固定两端速度**时，保持单位曲线下的面积，把另一手柄投影到等面积直线的可行部分。碰到单调性或手柄边界时限制主动手柄。线性段提供「线性」「两端缓」「中间缓」，非对称曲线只提供等时预设。
   - **固定起点速度**保留本段起速，**固定终点速度**保留末速。两个手柄可独立调整，另提供「缓入」「缓出」。设单位曲线面积为 $w$，平均速度为 $(1-w)R_i+wL_{i+1}$。改变面积后，根据原平均速度反算未固定端的速度。仅修改本段内侧速度，首速变化同步更新预备拍。到达 10–500 BPM 的边界时限制手柄，超界预设和恢复按钮置灰。时间轴按实际速度换算手柄位置，小图按新端点缩放。
   - 设 $T$ 为段长（秒），$u$ 为段内时间进度，$E$ 为三次贝塞尔缓动函数。由速度积分得到经过的拍数，整段拍数决定时长。
     $$u = \frac{t-t_i}{T}, \qquad B(u) = R_i + (L_{i+1} - R_i) E(u)$$
     $$T = \frac{60(s_{i+1} - s_i)}{\int_0^1 B(v)\,\mathrm{d}v}, \qquad s(t) = s_i + \frac{T}{60}\int_0^u B(v)\,\mathrm{d}v$$
   - 线性段的平均速度为 $(R_i + L_{i+1})/2$。匀速和线性段直接用公式换算。其余曲线按贝塞尔参数积分，通过牛顿迭代与二分法反查拍点对应的时间。插入关键帧时在对应参数处分割原曲线。删除中间帧后仅保留两外端速度，重新生成匀速段或线性段。
   - 时间轴小节与展开后的谱面小节一一对应。修改拍号时重算拍点网格，保留关键帧在各自小节中的相对位置。
3. **指针与小节线对轨**
   - 在 `V` 模式下，点击曲线选中该段起点右侧。左右同时命中时优先选右侧，再次点击已选标记可切换侧别。上下拖动或输入速度，点操作只改当前侧，段操作同步改变同一匀速段的两端。变速段的普通调速仅允许点操作。
   - **等时调速**是指针模式中独立于曲线固定模式的临时开关。按两端关键帧编号识别区间，两侧同时命中时优先保持当前段。输入或上下拖动任一端，保留拍数、两端绝对时间及邻段的外侧速度。段内拍点随速度重新分配。切段、清空选择、切换工具和重开时关闭，开关本身不进入历史或存档。
   - 默认**补偿另一端速度**，保持曲线形状。按秒曲线保持加权平均速度不变，旧版按拍曲线按原积分反解。若补偿速度超出 10–500 BPM，把补偿端设为对应边界，反算输入端并提示。每帧均从拖动起点计算，两端速度作为一次操作提交或取消。
   - **补偿曲线形状**只用于按秒变速段。保持另一端速度和本段平均速度，用两端速度差与被编辑端权重的乘积反求曲线面积。手柄在单位方框内时面积可取 0.05 至 0.95，超界时限制所选端速度并提示。匀速段和旧版按拍段禁用此选项，恢复到这两类段时回到默认补偿。
   - 在归一化小图中最小化两手柄位移平方和，沿面积约束的拉格朗日乘子二分求解。切分产生外伸手柄时，各轴限制在原控制点对与单位方框的凸包内，通过交替投影保持单调性，接近极限时优先保证目标面积。每次从拖动起点计算，端速和控制点一起提交或取消，保留预设记忆与曲线固定偏好。
   - 点击位置标签或右键内部关键帧，暂停播放并打开位置编辑窗。只接收展开小节编号与从零起算的拍偏移，显示原谱编号。按拍号分母计拍，弱起以实际长度为准。可按展开顺序选择上一小节线、本小节开头或下一小节线，自动将拍偏移归零。禁止水平拖帧、移动首尾、重合或越过邻帧。
   - 确认前只读预览目标时间与后续偏移。设关键帧后移 $d$ 个四分音符，前后段每个四分音符的平均时长为 $p$、$q$，本帧时刻改变 $dp$，下一帧及之后改变 $d(p-q)$。保留编号、全部速度、曲线和固定模式，不移动外部录音。应用只产生一次可撤销编辑，关闭或原位确认不改变工程。
   - 补偿曲线形状时禁用一键匀速。补偿另一端速度时，两端均改为本段四分音符拍数乘 60 再除以原秒数。关闭时按选中端设定速度。选中 B 的左侧，以该速度覆盖 A 的右侧。选中 B 的右侧，以该速度覆盖 C 的左侧。保留该段原有的预设、控制点和计时方式。再次通过点操作或等时调速拉开两端速度时恢复原曲线。转为匀速可单步撤销和重做。
   - 调速时，时间轴随当前关键帧的时刻变化等量平移，保持它原来的横坐标。上下拖动时维持按下时的速度刻度，超出显示范围才扩展。取消操作会恢复原视图。
   - 暂停时，指针模式下调速和修改曲线保留拍点，预备拍同样换算。对轨模式下保留绝对秒数，谱面根据新速度图更新到该时刻，方便先定位再拖入小节线。播放中及谱外录音区域保留秒数。撤销和重做以当前浏览位置为准，沿用原操作的定位规则。超出新范围时停在最近的边界。
   - 拖动谱面仅浏览。点击谱面定位时，若播放头在时间轴视野外或靠近边缘，则保持缩放并尽量将播放头移到中间。点击相邻可见位置时保留视图。底部滚动条旁的“回到游标”可手动执行相同的居中操作，离屏时高亮。该操作只平移视图，不计入撤销历史。
   - 在 `W` 模式下，单击小节线插入或选中关键帧，左右拖动或右键输入精确到毫秒的秒数。第一小节线固定在零秒，录音偏移通过拖动音频块调整。拖动按原始时刻加鼠标位移计算，视图保持不动。同一次拖动回到起点时恢复原快照，不留下临时关键帧或撤销记录。确认未改动的毫秒读数保留原始精度。
   - 对连续三帧 A、B、C，移动 B 时保持 A 的时刻。左侧可选点操作或段操作。右侧选择点操作或段操作时保持 C 的时刻，选择不变时保留 B 到 C 的速度，后续内容与 B 平移相同的时间。两种工具均按对应侧的曲线分别选择默认操作，匀速用段操作，变速用点操作且禁用段操作。手选保留到切换目标，指针模式区分关键帧和侧别，对轨模式区分小节线。悬停仅预览。
   - 根据两侧在 10 至 500 BPM 内能达到的时长求出共同可行范围，限制目标时刻。每次预览均从按下鼠标时的状态计算，松手只产生一次可撤销的编辑，按 `Esc` 取消。时间约束只作用于本次操作。
4. **局部助跑试听与撤回栈**：
   - 选中任一渐变变速区间点击“局部试听”时，播放头自动定位至该变速区间起点前 **1 整小节**（若起点即为第 1 小节则从头开始）启动实时合成试听，播完该变速区间后后延 1 拍自动停止。
   - 所有针对 `BPM` 关键帧、拍号、贝塞尔拉杆、小节线对轨及外部音频偏移的编辑均纳入不可变状态快照命令栈，支持多步 `Ctrl+Z` 撤回、`Ctrl+Y`（及 `Ctrl+Shift+Z`）重做，以及单段曲线“一键恢复预设”。

### 5.4 三段式游标与谱面渲染设计
1. **双模式高精度像素映射（构建者工程决策）**：利用 `alphaTab` 排版完成后生成的 `BoundsLookup` 坐标树，提取每个展开小节内音符符头中心坐标（`onNotesX`）与视觉包围盒，构建连续单调的空间映射函数 $X(s)$，并提供两种用户可随时无闪烁切换的模式：
   - **小节内匀速模式（默认推荐，`measureUniform`）**：以每个常规小节第 1 拍入拍点为小节锚点，在单个小节内部严格保持恒定线速度 $\frac{X_{i+1}-X_i}{\Delta s_i}$ 平滑滚动（对单全音符或整小节休止居中排版做左对齐保护，防止相邻小节被拖偏），消除混合时值与小节线头部留白引起的小节内抽搐加速。
   - **逐音符对位模式（`noteAligned`）**：逐拍提取各音符精确符头坐标；针对小节线前后因谱号、拍号或小节线间距产生的不占拍空白，自动将额外位移平摊至“上一小节末拍 $\to$ 本小节首拍”与“本小节首拍 $\to$ 第二拍”两段之间，并以本小节首拍音符视觉左缘作为下限钳位，降低跨小节速度峰值的同时保证踩点不失真。
2. **三段式摄像机与游标状态机**（设画布宽度为 $W$，长卷谱面总像素宽为 $L$，用户设定的游标驻留比例为 $p \in [0.10, 0.50]$，默认 $p = 0.25$，驻留像素位置 $x_{\text{anchor}} = p \cdot W$）：
   - **若曲谱极短（$L \le W$）**：全程谱面居左静止，游标按 $x_{\text{cursor}}(t) = X(s(t))$ 从左向右走完全曲。
   - **常规长谱（$L > W$）**：
     1. **预备拍阶段（$t_{\text{music}} < 0$）**：谱面偏移量 $\text{scrollX} = 0$（静止在最左端，完整展示谱号、调号与拍号），游标静止停在第 1 小节第 1 拍起始坐标 $X(0)$ 处。
     2. **起步阶段（$X(s) \le x_{\text{anchor}}$）**：谱面保持静止 $\text{scrollX} = 0$，游标向右移动 $x_{\text{cursor}} = X(s)$。
     3. **巡航阶段（$x_{\text{anchor}} < X(s) < L - (W - x_{\text{anchor}})$）**：游标水平锁定在 $x_{\text{cursor}} = x_{\text{anchor}}$，谱面向左亚像素平滑平移 $\text{scrollX} = X(s) - x_{\text{anchor}}$。
     4. **收尾阶段（$X(s) \ge L - (W - x_{\text{anchor}})$）**：谱面右边缘抵达画布右边缘后停止平移 $\text{scrollX} = L - W$，游标解除锁定继续向右移动 $x_{\text{cursor}} = X(s) - (L - W)$ 直至全曲结束。
   - **自由翻谱浏览与游标定位（交互扩展）**：编辑期间用户可直接在曲谱视口通过滚轮、拖拽或底部迷你定位条左右自由翻看曲谱并单击任意位置将游标与当前时间精准定位至对应拍点，同时保持当前浏览谱面不跳走；仅当当前浏览画面偏离该时间戳对应的视频预览画面时，才显示「回到视频预览画面」按钮以一键归位（而在下方时间轴操作或启动播放时自动维持视频预览跟踪）。
3. **视觉叠加层**：
   - **播放游标线**与**当前小节高亮底色框**（高亮框可选开关，颜色与透明度可调）。
   - **最左侧常驻轨道名角标**（可选开关）：开启后在每条轨道左边缘悬浮半透明乐器名缩写标签，巡航滚谱至曲中时依然能一眼区分多把吉他或键盘分轨。
   - **画面顶部视觉节拍器**（当开启预备拍或曲中节拍器且勾选“画面显示”时渲染）：根据当前小节拍号动态生成对应数量的节拍指示灯（如 `4/4` 为 4 颗、`3/4` 为 3 颗），第 1 拍强拍采用醒目主色放大高亮脉冲，其余弱拍采用次色高亮。
4. **全屏模式与透明叠加横条模式**：
   - **全屏模式**：默认 `1920x1080`（可选 `2560x1440`、`3840x2160` 或自定义宽高），非透明纯色背景（默认浅色纸面风，支持切换暗色主题或自定义背景色），谱面在纵向自动居中排布并支持整体缩放调节。
   - **叠加横条模式**：支持输出紧凑横条画幅（如 `1920x360` 等自定义横条尺寸）或 `16:9` 全画幅透明底底部定位模式；画布空白处保持 `Alpha = 0` 纯透明，谱条衬底采用**左右直达画幅边缘、四角直角无圆角**的通栏形态，纵向高度**随当前勾选轨道与谱表的实际包围盒高度动态自适应贴合**，并配备**衬底不透明度滑块（`0% ~ 100%`，默认 `70%`）**及**谱线/品格数字/音符颜色选择器（含白底黑字、黑底白字预设）**。

### 5.5 音频引擎、混音与离线视频导出管道
1. **双源音频与变速合成**：
   - `alphaTab` 默认生成的 `MIDI` 仅基于原谱静态速度；因此当用户编辑了速度映射表（含贝塞尔连续变速或小节线对轨）后，系统根据统一速度映射表重新计算所有音符事件与推弦/滑音控制器事件的精确采样点时间戳，驱动 `SoundFont`（`.sf2` / `.sf3`）合成引擎离线渲染出与修改后速度 `100%` 同步的多轨合成音频流，并应用分轨音量、静音、独奏设置。
   - 节拍器音频采样（区分强拍清脆高音与弱拍低音）按速度映射表每一拍精确采样位置叠加混入。
   - 外部导入音频经解码重采样至统一采样率（`48000 Hz`）后，支持直接拖入时间轴并实时预览落点吸附位置，支持在 `[-24 dB, +12 dB]` 范围调节音量增益并实时反映于波形包络与回放中，再按毫秒偏移量 $\Delta t_{\text{audio}}$（允许为负值以将曲目首拍对齐至 $0.000\text{s}$）与合成音轨、节拍器音轨进行高精度浮点混音并做防削波限幅保护，生成主音轨。
   - **负时间音频过滤、首尾裁剪线与导出时间边界（构建者工程决策）**：
     - 设预备拍起始时刻为 $t_{\text{preStart}} = -T_{\text{pre}}$（若关闭预备拍则为 $0.000\text{s}$）。外部音频轨道始终提供**结束裁剪线** $t_{\text{clipEnd}}$（默认位于音频结尾 $\Delta t_{\text{audio}} + D_{\text{audio}}$，限制在 $(t_{\text{clipStart}}, \Delta t_{\text{audio}} + D_{\text{audio}}]$ 之间），其后的音频波形置灰并丢弃。
     - 提供独立于预备拍开关之外的**“保留 0 秒前音频”**手动开关（默认**关闭**）：
       1. **关闭时（默认）**：$0.000\text{s}$ 之前的所有外部音频波形自动置灰并在播放与导出时直接丢弃（绝不混入预备拍期间的节拍器声中），外部音频准时于 $0.000\text{s}$ 切入；视频渲染起点为 $t_{\text{renderStart}} = t_{\text{preStart}}$。
       2. **开启时**：外部音频轨道额外显示可拖拽与编辑数值的**起始裁剪线** $t_{\text{clipStart}}$（默认位于音频开头 $\Delta t_{\text{audio}}$，限制在 $[\Delta t_{\text{audio}}, t_{\text{clipEnd}})$ 之间），裁剪线之前的音频置灰并丢弃；视频渲染起点取起始裁剪线与预备拍起点的较小值，即 $t_{\text{renderStart}} = \min(t_{\text{clipStart}}, t_{\text{preStart}})$。在 $[t_{\text{renderStart}}, 0)$ 区间内，曲谱画面保持在起始就绪态（谱面居左静止，游标停于第 1 小节第 1 拍）。
     - **视频渲染终点**：未启用外部音频时，终点取曲谱末尾加上 `1.5s` 音源自然余韵衰减，即 $t_{\text{renderEnd}} = t_{\text{scoreEnd}} + 1.5\text{s}$；启用外部音频时，终点取曲谱末尾与结束裁剪线的较大值，即 $t_{\text{renderEnd}} = \max(t_{\text{scoreEnd}}, t_{\text{clipEnd}})$（在 $t_{\text{scoreEnd}}$ 之后的尾奏淡出阶段，谱面停留在最右端保持收尾静止态），同时时间轴亦支持用户手动调整导出范围入出点。
2. **高速防爆显存切片与 `FFmpeg` 离线编码管道**：
   - 一首 5 分钟的摇滚曲目横向拉直后总宽度可达数万至十余万像素，单张巨型纹理会超出显存上限；因此导出器利用 `alphaTab` 原生支持的分块渲染回调（`partialRenderFinished` + `@coderline/alphaskia`），将整条透明底高清谱面切分为固定宽度的内存图像分片。
   - 逐帧合成器按 `60fps`（或 `30fps`）遍历每一帧时间戳 $t_k = k / \text{fps}$，反查拍位置 $s(t_k)$ 与像素坐标 $X(s(t_k))$，仅拼接当前视口命中的 1~2 张相邻谱面瓦片，叠加衬底卡片、当前小节高亮框、游标线、左侧轨道角标与顶部视觉节拍器，将原始 `RGBA` 帧字节流经标准输入管道直传 `FFmpeg`：
     - **全屏模式**：默认编码为 `H.264`（`yuv420p`，`.mp4` / `.mkv` / `.mov`）配 `AAC` 高码率音频。
     - **透明叠加横条模式**默认使用 `.webm`（`libvpx-vp9 -pix_fmt yuva420p`），可选 `.mov` 的无损 PNG（`png -pix_fmt rgba`）或 ProRes 4444（`prores_ks -profile:v 4444 -pix_fmt yuva444p10le`）。默认无声，WebM 可附 Opus，两种 MOV 均可附 PCM 或 AAC。
   - 导出过程提供实时进度条、预计剩余时间与随时取消按钮。

---

## 6. 留给构建者的工程决策空间

在满足上述全部产品行为与约束的前提下，以下实现细节交由开发构建阶段自主择优拍板（部分默认工程约定已在上文标注）：
1. **工程文件持久化（`.s2v`）** 第二阶段使用第 3 版格式保存曲谱与音频引用、轨道设置、左右速度、逐段曲线记忆、音频偏移和画面设置。读入第 1 版时按原来实际播放的速度重建左右端点，并在旧对轨位置补齐关键帧。第 1、2 版中已有的变速段保留按拍计时，另存后仍保留。显式选择「转为按秒编辑」时，仅该段改变计时方式，段内拍点可能变化，保留两端速度、时刻和后续对轨。无法等时转换的旧段继续按拍计时。需要兼容旧软件时应保留旧文件。
2. **前端状态管理与本地工具链选型**：构建工具（如 `electron-vite`）、状态容器（如 `Zustand` + `Immer` 实现撤回栈）、桌面界面组件样式方案与具体面板停靠比例。
3. **默认内置开源音源包选型**：在满足体积适中（建议压缩后几十 MB 量级）、摇滚三大件加键盘听感均衡且开源协议完全允许随软件分发的前提下，挑选具体的通用 `.sf2` / `.sf3` 音源文件并内置默认节拍器清脆敲击采样。
4. **离线渲染瓦片尺寸与并发缓冲队列大小**：根据内存占用与吞吐效率平衡调优 `alphaSkia` 分片宽度及 `FFmpeg` 管道背压控制。

---
---

<a id="english"></a>

See the [phase 3 design](2026-12-19-phase3.md#english) for projects, recovery and sound banks.

# Score2Video Project Design Specification

- **Date**: 2026-12-15
- **Target Platform**: Windows 10 / 11 (x64) Desktop
- **Positioning**: A desktop application for rock bands and musicians to generate smooth horizontal-scrolling dynamic score videos with precision tempo curve editing and live-audio synchronization.

---

## 1. Intent and Background

Rock band musicians (guitar, bass, drums, keyboard, and full-band arrangements) frequently need to convert static notation/tablature files into dynamic, audio-synced horizontal-scrolling score videos—both as full-screen rehearsal/practice playthroughs and as transparent horizontal score strips overlaid onto live performance videos.

Existing workflows suffer from major pain points:
1. Screen-recording real-time playback inside notation software is prone to frame drops and audio-visual drift, takes at least full song duration, and cannot natively export true transparent-background overlay strips.
2. Many scrolling tab videos sweep a cursor from left to right and abruptly teleport back to the left while flipping the entire page, breaking sight-reading lookahead flow.
3. Aligning scores against older live or analog rock recordings with natural drummer tempo drift lacks waveform visualization and barline alignment tools; meanwhile, gradual tempo changes (`accelerando` / `ritardando`) lack customizable smooth transition curves and localized auditioning.

**Score2Video** provides an end-to-end desktop workflow: import score → select tracks and visual layout → edit tempo curves and align audio → deterministically render frame-exact video offline.

---

## 2. Goals, Non-Goals, and Anti-Goals

### 2.1 Goals
1. **Mainstream Rock & Universal Score Import**: Natively import and parse the full `Guitar Pro` family (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) and `MusicXML` standards (`.musicxml`, `.xml`, `.mxl`), covering guitar, bass, drums, keyboard, and multi-track band full scores.
2. **Automatic Linear Repeat Unrolling**: Automatically expand repeats, alternate endings (1st/2nd endings), and navigation jumps (`D.C.`, `D.S.`, `Coda`, `Fine`) into a single continuous playback timeline prior to horizontal layout while preserving original score measure numbers on screen for band rehearsal reference.
3. **Track & Staff Display Controls**: Allow selecting which instrument tracks to render; per-track toggling between "Tablature only", "Standard notation only", or "Standard notation + Tablature"; and an optional pinned track-name badge on the far-left edge of the viewport.
4. **Three-Stage Smooth Playhead & Scrolling Choreography**: Eliminate jarring page refreshes via seamless three-stage motion—start with stationary score while playhead moves from Measure 1 Beat 1 to a configurable anchor ratio (default `25%`, adjustable slider `10%–50%`); cruise with locked playhead while the score translates smoothly right-to-left; finish by stopping score translation when the final measure hits the right viewport edge while the playhead sweeps through the remaining beats—paired with a toggleable current-measure highlight box.
5. **Editor-Grade Timeline & Continuous Tempo Curve Editing**:
   - Automatically detect initial `BPM`, time signatures, and mid-song tempo/signature changes from the score file (leaving fields blank for manual user input if detection fails).
   - Provide a horizontally zoomable timeline displaying beat ticks and measure lines, with a manual toggle for magnetic snapping to beats and barlines.
   - Allow inserting mid-song keyframes to change `BPM` and time signatures, updating timeline beat/measure grids instantaneously.
   - A dedicated tempo lane supports accelerando and ritardando. Lock both tempos or either endpoint and shape the ramp with **cubic Bézier handles** or compatible presets. Support preset reset, local audition with a one-measure lead-in, undo and redo (`Ctrl+Z` / `Ctrl+Y`).
6. **Dual Tool Modes & Millisecond Live-Audio Alignment**:
   - Support importing external audio (`WAV`, `MP3`, `FLAC`, `OGG`, `AAC`/`M4A`) with clear audio waveform rendering on the timeline and `1ms`-precision audio start offset adjustment (including dragging into negative time before `0s` or right-click numeric entry).
   - Provide an explicit **"Keep Pre-0s Audio"** toggle (default: off) together with draggable/editable **Start Trim** and **End Trim** lines on the external audio clip, visually graying out and discarding trimmed/masked segments on export.
   - Use the `V` pointer for preview and tempo edits. Use `W` to drag barlines or right-click to enter a time. Both tools share one set of tempo keyframes.
7. **Versatile Metronome**: Independent switches for a pre-roll Count-in (adaptive to the opening time signature—1 full measure by default, user-configurable measure/beat count, pickup-measure aware) and an In-Song metronome; whenever enabled, users can independently choose "Visual only (top of video frame)", "Audio only", or "Both Visual and Audio".
8. **Built-in SoundFont Synthesis & Per-Track Mixer**: Bundle a permissive, high-quality open-source rock `SoundFont` (`.sf2` / `.sf3`) bank and support loading custom `.sf2` / `.sf3` files; provide a master synth toggle plus per-track Volume, Mute, and Solo controls (enabling instant export of minus-one backing track playthrough videos).
9. **Dual-Mode High-Frame-Rate Offline Video Export**: Default `60fps` (`30fps` optional) deterministic offline rendering pipeline:
   - **Full-Screen Video Mode**: Export `.mp4 (H.264)` by default (plus `.mkv`, `.mov`) at `1080p`, `2K`, `4K`, or custom resolutions.
   - **Overlay Horizontal Strip Mode (True Transparent Background)** defaults to `.webm (VP9 Alpha)` with `.mov (PNG)` and `.mov (Apple ProRes 4444)` as alternatives. The backdrop opacity ranges from `0%` (transparent) to `100%` (opaque) and defaults to `70%`. Staff lines, fret numbers and notes have customizable colors with built-in light and dark themes.

### 2.2 Non-Goals (Explicitly Out of Scope for v1)
1. **No Note-Level Score Authoring**: Modifying pitches, fret numbers, or adding musical articulations is out of scope (authoring happens in dedicated notation tools).
2. **No `.mid` / `.midi` Import as Sheet Music**: Standard `MIDI` lacks guitar/bass string-fret fingerings and rock articulations; legacy `.ptb`, `.tg`, and unexported native `.mscz` packages are also excluded in v1.
3. **Confirm automatic alignment**. Local analysis proposes barlines for audition. Keep waveform editing, millisecond offsets, manual alignment and anchor-based recalculation available. Only explicit confirmation changes the project.
4. **Windows Only for v1**: macOS and Linux support are deferred.
5. **No Commercial `VST3` Plugin Hosting**: Internal synthesis targets standard `.sf2` / `.sf3` SoundFonts; users wanting heavy commercial studio plugins can export stems/mixes from their DAW and import the audio file.

### 2.3 Anti-Goals (Failure Conditions)
1. **Never use page-flip refreshes or cursor teleportation** that disrupt sight-reading lookahead.
2. **Never export video via real-time screen capture**, which introduces dropped frames and timing jitter.
3. **Never output fake transparency (black, white, or chroma-key green fill)** when Transparent Overlay Strip mode is chosen.
4. **Never allow accidental barline dragging during normal timeline scrubbing**.
5. **Never strip, crop, or obscure the required `alphaTab` rendering attribution**.

---

## 3. Constraints and Compliance

1. **Runtime Environment**: Windows 10 / 11 (x64), operating 100% offline for parsing, previewing, synthesis, and video encoding.
2. **`alphaTab` Open-Source Attribution Compliance**: Under `alphaTab`'s `MPL-2.0` terms and attribution policy, scores exceeding 10 measures or 2 rendered tracks display a small `♪ alphaTab.net` credit above the end of the first group of bars. Score2Video must preserve this credit untouched in rendered outputs.
3. **Bundled Asset Licensing**: Bundled `.sf2` / `.sf3` SoundFonts and the packaged `FFmpeg` binary must carry redistributable open-source licenses with full attribution notices surfaced in the application's About dialog.

---

## 4. Architectural Approaches Considered

Three concrete architectures for Windows were evaluated prior to specification:

| Dimension | Route A (Selected): `Electron` + `React` / `TypeScript` + `alphaTab` + `alphaSkia` + `FFmpeg` | Route B: `.NET 8 (C#)` + `WPF` + `AlphaTab.Windows` + `SkiaSharp` + `NAudio` + `FFmpeg` | Route C: `Electron` + `React` / `TypeScript` + Standalone Parsers + `VexFlow 5` + `FFmpeg` |
| :--- | :--- | :--- | :--- |
| **Score Parsing & Rock Notation Fidelity** | Native support for `.gp3`–`.gp8` & `MusicXML`, palm mutes, bends, slides, drum staves, and `SoundFont` playback | Identical fidelity (transpiled from the same `alphaTab` core into C#) | Requires custom adapters mapping five generations of `Guitar Pro` features onto `VexFlow`; high layout risk |
| **Timeline, Waveform & Bézier Curve UI** | HTML5 `Canvas` + `React` excels at zoomable DAW timelines, waveforms, and Bézier handles with clean maintainability | Custom `WPF` drawing controls require substantially more boilerplate for modern editor polish | Same as Route A |
| **Attribution & Footprint** | ~120MB package; includes small `♪ alphaTab.net` mark near start of scores >10 bars | Smaller binary & slightly lower RAM; carries the same `♪ alphaTab.net` mark | `MIT`-licensed zero third-party score watermark, at 4–5x higher engineering cost |
| **Offline Export Pipeline** | Node main process drives native C++ `alphaSkia` into tiled RGBA buffers piped straight to `FFmpeg` | Native multi-threaded `SkiaSharp` piped to `FFmpeg` | Headless `VexFlow` canvas stitching piped to `FFmpeg` |

**Decision**: **Route A** was selected by the user. It unifies the entire application under a single maintainable `TypeScript` codebase, delivers Guitar Pro-grade rock engraving out of the box, supports expressive timeline/curve UI construction, and achieves fast frame-exact video export via native `alphaSkia` + `FFmpeg`.

---

## 5. Core Architecture and Detailed Mechanics

### 5.1 Layered System Architecture

```mermaid
flowchart LR
    subgraph UI["Renderer Process (React + Canvas Workspace)"]
        P1["Score Preview Viewport<br/>(60fps 3-Stage Scroll + Visual Metronome)"]
        P2["Track & Appearance Inspector<br/>(Track Filter / Staff Mode / Overlay Styling)"]
        P3["Non-Linear Timeline Editor<br/>(V/W Tools / Waveform / Snap Grid / Bézier Tempo Lane)"]
    end

    subgraph Core["Core Domain Model (Pure TypeScript)"]
        M1["Score Unroller<br/>Linearizes Repeats & Jumps with Original Bar Numbers"]
        M2["Unified Tempo Map<br/>Two-Sided Keyframes + Cubic Bézier Integration + Barline Alignment"]
        M3["Spatial Coordinate Map<br/>Beat Position s ↔ Sub-Pixel Score Coordinate X(s)"]
        M4["Command History Stack<br/>Full Undo / Redo Across Timeline, Curves & Audio Offset"]
    end

    subgraph Engine["Main Process Offline Audio/Video Pipeline (Node.js + Native)"]
        E1["Offline Audio Mixer<br/>(Tempo-Remapped SoundFont Synth + Metronome Clicks + External Audio)"]
        E2["Tiled High-Res Score Rasterizer<br/>(@coderline/alphaskia Native RGBA Transparent Tiles)"]
        E3["Frame Compositor & Encoder Pipe<br/>(60fps Viewport Blit + Overlays → FFmpeg MP4 / WebM / MOV (PNG or ProRes 4444))"]
    end

    UI <--> Core
    Core --> Engine
```

### 5.2 Score Import and Linear Repeat Unrolling
1. **Parsing**: `alphaTab.importer.ScoreLoader` parses input byte buffers into an in-memory `Score` model, extracting initial `BPM`, per-measure time signatures, and embedded tempo automations (including gradual tempo markers) into the initial `Tempo Map` (leaving tempo unset for user entry if absent).
2. **Repeat Unrolling (Builder Call)**:
   - Because `alphaTab`'s default horizontal layout draws written measures once and jumps the playback cursor backward on repeats, Score2Video runs a **Score Unrolling transform** on the in-memory `Score` AST before rendering: it expands `MasterBars` and track `Bars` in true performance order across repeat signs, repeat counts, alternate endings, and `D.C.` / `D.S.` / `Coda` / `Fine` jumps, strips repeat barlines from the flattened sequence, and annotates each measure with its original written measure number. A maximum repeat-pass guard of `16` iterations prevents infinite loops on malformed scores.
3. **Track & Staff Filtering**: Users toggle visibility per track and independently switch `showTablature` and `showStandardNotation` per track (percussion tracks default to standard 5-line drum notation; keyboard tracks default to standard grand staff).

### 5.3 Unified Time Coordinate System and `Tempo Map` Mathematics
1. **Anchoring Internal Time Zero at Unrolled Measure 1, Beat 1 (Builder Call)**:
   - Internal musical time $t_{\text{music}} = 0.000\text{s}$ is permanently anchored to Unrolled Measure 1, Beat 1 ($s = 0$).
   - External audio start offset $\Delta t_{\text{audio}}$ is stored relative to $t_{\text{music}} = 0$.
   - When the pre-roll Count-in (duration $T_{\text{pre}}$) is enabled, it occupies $t_{\text{music}} \in [-T_{\text{pre}}, 0)$, shifting final video timestamps by $t_{\text{video}} = t_{\text{music}} + T_{\text{pre}}$. **Consequently, toggling Count-in on/off or changing count-in length never desynchronizes an already-aligned external audio track or aligned barlines.**
   - When Measure 1 is an incomplete pickup measure (anacrusis), the count-in plays the configured full measure(s) in the opening time signature and flows seamlessly into the pickup beats (with optional manual beat-count override).
2. **Tempo keyframes and segment timing**
   - Positions $s_i$ are measured in quarter-note beats. Each keyframe has independent incoming and outgoing tempos $L_i$ and $R_i$. The first keyframe has only an outgoing tempo, the last only an incoming tempo. Different values on one keyframe create an instantaneous change.
   - A segment connects $R_i$ to $L_{i+1}$. Equal values give constant tempo and retain the segment’s curve settings. Different values restore the selected preset or custom curve, defaulting to linear. Both the curve editor and timeline plot tempo against elapsed time. Slowing down produces a downward slope in both views.
   - Shaping a ramp preserves both endpoint times and neighboring segments. Both views share control points. Changing the lock mode affects only that segment's settings, reuses its timing and supports undo and redo. Projects store the mode for each segment. Split segments inherit independent copies. New segments and older segments without a mode default to locking both tempos. Direct tempo edits, flattening and alignment retain their own timing rules.
   - **Lock both tempos** preserves the area under the normalized curve by projecting the opposite handle onto the feasible part of the equal-area line. Limit the active handle at monotonicity or handle bounds. Linear ramps offer Linear, Gentle Ends and Gentle Middle. Asymmetric ramps offer only presets with the same duration.
   - **Lock starting tempo** keeps the starting tempo and **Lock ending tempo** keeps the ending tempo. The handles move independently and Ease In and Ease Out are also offered. For normalized area $w$, the average tempo is $(1-w)R_i+wL_{i+1}$. Solve for the unlocked endpoint using the original average after changing the area. Only the tempo inside the ramp changes. Changes to the opening tempo also update the count-in. Limit drags at 10–500 BPM and disable presets and resets outside that range. The timeline uses actual tempo coordinates while the editor scales to the new endpoints.
   - Let $T$ be the duration in seconds, $u$ the elapsed fraction of that duration and $E$ a cubic Bézier easing function. Integrating tempo gives the beats played. The total beat count determines the duration.
     $$u = \frac{t-t_i}{T}, \qquad B(u) = R_i + (L_{i+1} - R_i) E(u)$$
     $$T = \frac{60(s_{i+1} - s_i)}{\int_0^1 B(v)\,\mathrm{d}v}, \qquad s(t) = s_i + \frac{T}{60}\int_0^u B(v)\,\mathrm{d}v$$
   - The average tempo of a linear ramp is $(R_i + L_{i+1})/2$. Constant and linear segments use closed-form expressions. Other curves use integration in the Bézier parameter and a combination of Newton’s method and bisection to find the time of a beat. Inserting a keyframe subdivides the curve at the corresponding parameter. Deleting an interior keyframe joins the outer endpoints with a fresh constant or linear segment.
   - Each timeline measure corresponds to one unrolled score measure. A time signature change updates the beat grid and preserves each keyframe’s relative position within its measure.
3. **Pointer and barline alignment**
   - In `V`, clicking a curve selects the right side of its starting keyframe. Overlapping hits favor the right side. Clicking the selected marker again switches sides. Drag vertically or enter a tempo. Point changes only that side. Span changes both ends of the same constant-tempo segment. Ordinary ramp edits only allow Point.
   - **Keep Duration** is a temporary Pointer option independent of the curve lock mode. Identify a segment by both keyframe IDs and favor the current segment on overlapping hits. Typing or dragging either endpoint preserves the beat count, both absolute endpoint times and neighboring tempos. Beats inside the segment shift with the tempo. Changing segments, clearing the selection, switching tools or reopening the project turns the option off. The switch itself stays out of history and saved files.
   - The default **Adjust Opposite Tempo** preserves curve shape. Time-based curves retain their weighted average tempo. Legacy beat-based curves use the inverse of the original duration integral. If the opposite tempo would fall outside 10–500 BPM, set it to the relevant limit, solve for the selected tempo and notify the user. Calculate each preview from the drag baseline and commit or cancel both changes as a single edit.
   - **Adjust Curve Shape** applies only to elapsed-time ramps. Keep the opposite tempo and segment mean fixed. Preserve the product of the tempo difference and the edited endpoint’s weight to solve for the curve area. Handles in the unit square allow areas from 0.05 to 0.95. Limit the selected tempo and notify the user at the boundary. Disable this option for constant and legacy beat-based segments and restore default compensation when returning to either.
   - Minimize the sum of squared handle displacements in the normalized editor by bisecting the Lagrange multiplier for the area constraint. For handles extending beyond the square after splitting, constrain each axis to the convex hull of the original coordinate pair and the unit square. Alternate projections to preserve monotonicity and prioritize the target area near the limits. Use the initial drag state throughout. Commit or cancel the tempo and control points together, retaining the preset and curve lock preference.
   - Clicking the position label or right-clicking an interior keyframe pauses playback and opens the position editor. Accept only a measure number in playback order and a zero-based beat offset. Display the original measure number. Count beats using the denominator and respect actual pickup length. Offer shortcuts to the previous, current and next barlines in playback order, resetting the offset to zero. Prevent horizontal dragging, moving the first or last keyframe, and crossing or overlapping neighbors.
   - Preview the target time and downstream shift as read-only values. For a move of $d$ quarter notes with mean durations $p$ and $q$ seconds per quarter note in the preceding and following segments, the current time changes by $dp$ and later keyframes shift by $d(p-q)$. Preserve the keyframe ID, all tempos, curves, lock modes and recording position. Apply creates one undoable edit. Closing or retaining the same position leaves the project unchanged.
   - Adjust Curve Shape disables Constant. With Adjust Opposite Tempo selected, both tempos become 60 times the quarter-note count divided by the original duration in seconds. With Keep Duration off, use the selected tempo. Selecting B’s left side copies its tempo to A’s right side. Selecting B’s right side copies its tempo to C’s left side. The segment retains its preset, control points and timing basis. Making the endpoints differ with Point or Keep Duration restores the previous curve. The action supports single-step undo and redo.
   - During a tempo edit, the timeline pans by the change in the keyframe’s time to keep its horizontal position fixed. A vertical drag keeps the initial tempo scale until it exceeds that range. Cancelling restores the original view.
   - While paused, tempo and curve edits in Pointer mode preserve the beat, including during count-in. Alignment mode preserves absolute time and redraws the score at that time so users can locate a sound and drag a barline to it. Playback and audio outside the score and count-in retain elapsed time. Undo and redo apply the original edit’s rule at the current browsing position. Positions outside the new range move to the nearest boundary.
   - Drag the score to browse. Clicking the score to seek centers an offscreen or near-edge playhead where possible, preserving zoom. Clicks on nearby visible positions leave the timeline in place. Return to Playhead beside the timeline scrollbar requests the same centering manually and lights up when the playhead is off screen. It only pans the view and adds no undo entry.
   - In `W`, click a barline to insert or select its keyframe. Drag horizontally or right-click to enter seconds to millisecond precision. The first barline stays at zero. Move the audio clip to adjust the recording offset. A drag adds the pointer displacement to the exact original time without panning. Returning to the starting position during the same drag restores the original snapshot without leaving an extra keyframe or undo entry. Confirming the unchanged millisecond display preserves the original precision.
   - With consecutive keyframes A, B and C, moving B preserves A’s time. The left side offers Point or Span. On the right, Point or Span preserves C’s time. Keep retains the tempo of B–C and shifts subsequent music by the same time delta as B. Both tools choose independently for each side. Constant segments default to Span. Ramps default to Point and disable Span. Manual choices apply to the current keyframe side in Pointer mode or barline in Alignment mode. Hovering only previews the options.
   - The solver limits the requested time to the interval allowed by both sides at 10–500 BPM. Each preview uses the state at drag start. Releasing commits one undoable edit, and `Esc` cancels it. Time constraints apply only to this gesture.
4. **Lead-In Segment Audition & Undo/Redo Stack**:
   - Clicking "Audition Segment" on a continuous tempo transition starts real-time preview **1 full measure prior** to the transition start (or from Measure 1 if at the beginning) and stops 1 beat after the transition end.
   - All edits to `BPM` keyframes, time signatures, Bézier handles, barline alignment, and audio offsets push immutable snapshots onto the Undo/Redo stack (`Ctrl+Z`, `Ctrl+Y` / `Ctrl+Shift+Z`), alongside a one-click "Reset Curve to Preset" action.

### 5.4 Three-Stage Playhead Choreography and Visual Composition
1. **Dual-Mode Sub-Pixel Spatial Mapping (Builder Call)**: Using `alphaTab`'s `BoundsLookup` geometry tree after horizontal layout, Score2Video extracts notehead center coordinates (`onNotesX`) and beat visual bounds across all unrolled measures to construct a continuous, strictly monotonic spatial map $X(s)$ with two instant-switchable modes:
   - **Intra-Measure Uniform Velocity Mode (Default, `measureUniform`)**: Anchors each measure to its Beat 1 entry position (with a left-alignment guard for centered whole-bar rests or single whole notes) and interpolates linearly at constant horizontal velocity within each measure, preventing intra-measure lurches caused by $\sqrt{2}$ rhythmic engraving and pre-beat barline headers.
   - **Note-Aligned with Barline Cushioning Mode (`noteAligned`)**: Interpolates beat-by-beat across exact notehead centers while cushioning extra barline header whitespace smoothly across the outgoing final beat and incoming first-to-second beat interval, clamped to the incoming Beat 1 visual left edge to preserve rhythmic landing accuracy while reducing cross-barline speed spikes.
2. **Three-Stage Camera & Playhead State Machine** (for canvas width $W$, total rendered score width $L$, user anchor ratio $p \in [0.10, 0.50]$ defaulting to $p = 0.25$, and $x_{\text{anchor}} = p \cdot W$):
   - **Short Score Fallback ($L \le W$)**: Score remains stationary on the left; playhead sweeps $x_{\text{cursor}}(t) = X(s(t))$ across the score.
   - **Standard Score ($L > W$)**:
     1. **Count-In Phase ($t_{\text{music}} < 0$)**: $\text{scrollX} = 0$ (stationary at left edge showing clefs, key, and time signatures); playhead rests at Measure 1 Beat 1 ($X(0)$).
     2. **Launch Phase ($X(s) \le x_{\text{anchor}}$)**: $\text{scrollX} = 0$; playhead advances rightward $x_{\text{cursor}} = X(s)$.
     3. **Cruise Phase ($x_{\text{anchor}} < X(s) < L - (W - x_{\text{anchor}})$)**: Playhead locks at $x_{\text{cursor}} = x_{\text{anchor}}$; score translates smoothly right-to-left by $\text{scrollX} = X(s) - x_{\text{anchor}}$ with sub-pixel anti-aliasing.
     4. **Landing Phase ($X(s) \ge L - (W - x_{\text{anchor}})$)**: Score stops at right boundary $\text{scrollX} = L - W$; playhead unlocks and advances rightward $x_{\text{cursor}} = X(s) - (L - W)$ to the final beat.
   - **Free Score Browsing & Click-to-Seek**: While paused during editing, users can freely scroll, drag, or scrub along the score viewport and click any notation position to jump the playhead cursor directly via pixel-to-beat lookup without snapping the viewport away; whenever the view diverges from the active timestamp's framed video preview, a "Return to Video Preview" button appears for one-click re-centering (while timeline scrubbing and playback always follow standard video framing).
3. **Visual Overlays**:
   - **Playhead vertical cursor** and **toggleable current-measure highlight box**.
   - **Optional pinned left-edge track badges**: Semi-transparent instrument labels pinned at the left margin of each staff system so multi-track scores remain identifiable mid-song.
   - **Top-of-Frame Visual Metronome** (rendered during Count-in and/or In-Song when visual mode is active): Dynamically renders beat indicators matching the active measure's time signature numerator, pulsing Beat 1 with primary accent emphasis and secondary beats with subtle highlights.
4. **Full-Screen vs. Transparent Overlay Strip Modes**:
   - **Full-Screen Mode**: Defaults to `1920x1080` (`2560x1440`, `3840x2160`, or custom dimensions available) with solid customizable background (light paper default, dark theme, or custom color) and vertical centering/zoom controls.
   - **Transparent Overlay Strip Mode**: Supports compact strip dimensions (e.g., `1920x360` or custom) or bottom-aligned `16:9` transparent frame; keeps surrounding canvas at `Alpha = 0` while rendering a **sharp-cornered, full-width edge-to-edge backdrop strip whose vertical height dynamically matches the active rendered tracks and staves**, paired with a **backdrop opacity slider (`0%–100%`, default `70%`)** and **custom color pickers for staff lines, fret numbers, and notes (with light/dark presets)**.

### 5.5 Audio Synthesis, Mixing, and Offline Video Encoding Pipeline
1. **Dual Audio Sources & Tempo-Remapped Synthesis**:
   - Rather than relying on static `MIDI` timing from the raw score file, Score2Video remaps all note and pitch-bend/articulation events through the edited `Tempo Map` to sample-accurate timestamps, rendering multi-track audio offline via the `SoundFont` (`.sf2` / `.sf3`) synthesizer while honoring per-track Volume, Mute, and Solo states.
   - Metronome click samples (distinct accented `Tick` and unaccented `Tock`) are mixed at exact beat sample indices.
   - User-imported external audio supports dropping directly onto the timeline with live snapped start-position preview and adjustable volume gain across `[-24 dB, +12 dB]` (reflected in real-time playback and waveform scaling), is decoded and resampled to `48000 Hz`, aligned by $\Delta t_{\text{audio}}$ (`1ms` resolution, allowing negative values so Beat 1 aligns with $t_{\text{music}} = 0.000\text{s}$), and summed with synthesized tracks and metronome clicks in 32-bit float with peak limiting.
   - **Pre-0s Audio Filtering, Trim Lines & Export Time Bounds (Builder Call)**:
     - Let the Count-in start timestamp be $t_{\text{preStart}} = -T_{\text{pre}}$ (or `0.000s` when Count-in is disabled). The external audio track always provides a draggable/editable **End Trim Line** $t_{\text{clipEnd}}$ (defaulting to audio end $\Delta t_{\text{audio}} + D_{\text{audio}}$, clamped to $(t_{\text{clipStart}}, \Delta t_{\text{audio}} + D_{\text{audio}}]$); audio after $t_{\text{clipEnd}}$ is grayed out and discarded.
     - An explicit **"Keep Pre-0s Audio"** toggle (default: **off**) operates independently of Count-in:
       1. **When off (default)**: Any external audio preceding `0.000s` is grayed out on the timeline and discarded during playback and export (never mixed into Count-in clicks), cutting in cleanly at `0.000s`; video render start is $t_{\text{renderStart}} = t_{\text{preStart}}$.
       2. **When on**: The external audio track exposes a draggable/editable **Start Trim Line** $t_{\text{clipStart}}$ (defaulting to audio start $\Delta t_{\text{audio}}$, clamped to $[\Delta t_{\text{audio}}, t_{\text{clipEnd}})$), graying out and discarding audio before $t_{\text{clipStart}}$; video render start is $t_{\text{renderStart}} = \min(t_{\text{clipStart}}, t_{\text{preStart}})$. During $[t_{\text{renderStart}}, 0)$, the score holds stationary in its initial ready state at Measure 1 Beat 1.
     - **Video Render End**: When no external audio is active, render end is $t_{\text{renderEnd}} = t_{\text{scoreEnd}} + 1.5\text{s}$ (allowing natural SoundFont release decay). When external audio is active, render end is $t_{\text{renderEnd}} = \max(t_{\text{scoreEnd}}, t_{\text{clipEnd}})$ (holding the score stationary at the final measure end during post-score audio ring-out), alongside optional manual timeline `In / Out` range markers.
2. **Tiled Rasterization & `FFmpeg` Encoding Pipe**:
   - Because a 5-minute horizontal score can span 50,000+ pixels in width (exceeding single-texture GPU limits), the exporter uses `@coderline/alphaskia`'s chunked rendering (`partialRenderFinished`) to rasterize the transparent score into bounded-width `RGBA` image tiles in memory.
   - For every frame $k$ at `60fps` (`30fps` optional), the compositor computes $t_k = k / \text{fps} \to s(t_k) \to X(s(t_k))$, blits only the 1–2 intersecting score tiles onto the target frame buffer, draws backdrop cards, measure highlights, playhead cursor, track badges, and visual metronome dots, and streams raw `RGBA` bytes directly into `FFmpeg` via `stdin`:
     - **Full-Screen Mode**: Encodes `H.264` (`yuv420p`, `.mp4` / `.mkv` / `.mov`) + high-bitrate `AAC` audio.
     - **Transparent Overlay Strip Mode** defaults to `.webm` (`libvpx-vp9 -pix_fmt yuva420p`). Both lossless PNG (`png -pix_fmt rgba`) and ProRes 4444 (`prores_ks -profile:v 4444 -pix_fmt yuva444p10le`) are available in `.mov`. Strips default to silence. WebM supports optional Opus and both MOV options support PCM or AAC.
   - Displays live export progress, estimated time remaining, and a cancel button.

---

## 6. Left to the Builder

Within the specifications and constraints above, the following engineering choices are delegated to implementation (with recommended defaults noted):
1. **Project persistence (`.s2v`)** in phase 2 uses version 3 to store score and audio references, track settings, left and right tempos, per-segment curve settings, audio offsets and visual settings. When reading version 1, the editor reconstructs both endpoints from the original playback tempos and adds missing keyframes at former alignment positions. Existing ramps from versions 1 and 2 retain beat-based timing across saves. Explicit conversion to elapsed time may change beat positions within that segment but preserves endpoint tempos, times and later alignments. Segments that cannot be converted at the same duration retain beat-based timing. Keep the original file for use with older builds.
2. **Build Tooling & UI State Containers**: Selection of bundler (`electron-vite`), immutable state store (`Zustand` + `Immer` for Undo/Redo), and panel docking/splitter layout ratios.
3. **Default Bundled Open-Source SoundFont Selection**: Selecting the specific redistributable General MIDI rock-capable `.sf2` / `.sf3` bank (balancing file size of tens of MBs with clean drum, bass, keyboard, and guitar playback) and crisp metronome click samples.
4. **Tile Width & Pipe Backpressure Tuning**: Optimizing `alphaSkia` horizontal chunk width and `FFmpeg` frame buffer queue depth for memory efficiency and throughput.
