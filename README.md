[简体中文](#简体中文) | [English](#english)

---

<a id="简体中文"></a>

# Score2Video

面向摇滚乐队与乐手的横向滚动动态乐谱视频生成与音轨对齐桌面工具（优先支持 Windows 10 / 11 64 位系统）。

## 核心功能

- **摇滚与通用曲谱支持**：支持导入 `Guitar Pro`（`.gp3`、`.gp4`、`.gp5`、`.gpx`、`.gp`）及 `MusicXML`（`.musicxml`、`.xml`、`.mxl`），自动按实际演奏顺序展开反复记号与跳房子并保留原谱小节号。
- **三段式无顿挫滚谱**：起步游标右移、巡航阶段游标锁死在可调位置（默认 `25%`，支持 `10% ~ 50%`）而谱面平滑左移、收尾谱面靠右停住并由游标走完末尾。
- **速度曲线与毫秒级实录对轨**：支持非均匀拍点与渐快/渐慢三次贝塞尔曲线编辑、局部助跑试听、`[V]` 指针预览与 `[W]` 小节线对轨工具分离、音频波形显示以及负时间音频开关与首尾裁剪线。
- **离线导出** 支持全屏视频、原生透明谱条和独立伴奏。可以导出整首或选段，导出期间可继续编辑。

## Windows 安装与便携使用

- 安装版运行 `Score2Video-版本号-Setup-x64.exe`。安装器注册 `.s2v` 工程文件。双击工程会交给当前窗口，已有修改时会询问是否保存。若 Windows 已指定其他默认程序，可用「打开方式」选择 Score2Video。
- 便携版把 `Score2Video-版本号-Portable-x64.zip` **完整解压到可写目录**，启动其中的 `Score2Video.exe`。保留同目录下的 `portable.flag`、`Data` 和 `SoundFonts`。升级时解压到新目录，关闭旧版后再迁移数据与音源。个人录音和临时音源仍需单独保管。
- 两版均含字体、内置音源和 FFmpeg，无需联网或另装编码器。单击左上角的应用名可查看版本和许可。开发构建未签名。

## 导出视频与伴奏

1. 打开工程并设置起始速度。在「画面」选轨道与谱表，设置字号、游标、高亮、轨道名和拍灯。画面按目标像素排版，改变编辑窗口大小不会改变成片。
2. 按 `Ctrl+E` 或点击「导出」。选择视频或音频，拖动导出预览的进度条检查片段。试听不会移动工程游标。支持每秒 30 或 60 帧，横屏、竖屏和 4K，可自定偶数宽高。
3. 选全曲、时间或小节。在时间轴拖动两端手柄或输入数字。时间范围含入点、不含出点，首拍为零秒，负数可保留预备拍和前奏。小节按当前演奏顺序从 1 起算，包含两端。小节线上有停留时，下一节从恢复的首拍开始。
4. 音频可跟随混音、仅合成或仅录音。视频还支持无声。首次导入录音会关闭合成，单独导出某个声源前须先打开它。预备与曲中拍声可分别控制。想要纯伴奏时关闭两种拍声。
5. 查看预计体积和时长，点「选择位置并导出」。可继续编辑，当前任务使用启动时的工程状态。取消或编码失败会清理临时文件。成功后可打开文件或所在目录。

| 用途 | 推荐选项 | 剪辑提示 |
| --- | --- | --- |
| 练习视频 | 全屏 MP4，默认 1920×1080、60 帧，H.264 与 AAC | 也可选 MKV 或 MOV |
| 叠加到演奏视频 | 默认 WebM · VP9 Alpha，无声，可附 Opus | 文件较小。放到实拍轨道上方，若显示黑底，试用 MOV · PNG |
| 无损透明谱条 | MOV · PNG，可附 PCM 或 AAC | 保留原始颜色和透明度，所有帧写入同一个 MOV 文件 |
| 剪辑中间文件 | MOV · ProRes 4444，可附 PCM 或 AAC | 适合需要 ProRes 的工作流程，文件通常较大 |
| 单独伴奏 | 48 kHz、24 位立体声 WAV | 与视频选相同范围，导入剪辑工程时对齐文件起点 |

透明横条默认只保留谱条高度，取消勾选可输出完整透明画布并贴底。已保存的工程沿用原选项。衬底默认不透明度为 70%。自动高度会给拍灯留白，指定高度放不下时等比缩小并提示。棋盘格和翻谱控件不会写进视频。

导出时，后台会提前绘制即将出现的谱面，复用相同位置的笔画。游标、高亮和拍灯仍逐帧计算。遇到复杂的连音或密集的多轨谱，进度可能暂时放慢。窗口根据滚动曲谱的实测码率估算文件大小，实际体积随谱面密度和滚动速度变化。估算值不会限制编码码率。

为剪映或 Premiere 准备素材时先试导几秒，确认当前版本能读出透明通道和所选音轨。录音偏移随工程导出，本机预览微调只影响试听。若要把曲谱首拍对准实拍中的某一刻，请计入负时间前奏。

参见[第四阶段设计](docs/superpowers/specs/2026-12-30-phase4-design.md)和[导出验收记录](docs/superpowers/plans/2026-12-30-phase4.md)。

## 导入与速度编辑

1. 在空白谱面中央点击 **导入曲谱或工程文件**。选择 Guitar Pro 或 MusicXML 曲谱开始新工程，选择 `.s2v` 继续原工程。也可以用下方的内置示例练习。
2. 按 `V` 进入指针模式。选中关键帧的左侧或右侧三角形，上下拖动或输入速度。**点操作**只改选中的一侧，**段操作**同时改变相邻匀速段的两端。点击曲线可选中该段起点的右侧。匀速段默认使用段操作，变速段默认使用点操作。
   - 已对齐两端时，在 BPM 旁打开 **等时调速**，输入速度或上下拖动三角形。默认选择 **补偿另一端速度**，改起点会自动补偿终点，改终点也一样。两端时刻、相邻段和曲线形状保持不变，段内拍点会重新分布。例如四拍匀速 120 BPM 占两秒，在线性段把起点改到 100，终点就会变为 140，仍占两秒。
   - 若另一端的速度也要保留，切到 **补偿曲线形状**。例如将线性段从 100 → 140 改为 90 → 140，软件会自动调整手柄，原来的两秒保持不变。调到曲线能表示的极限时，速度会停在边界并提示。要手动微调形状，仍使用下方的三个曲线固定模式。
   - 匀速段请先用「补偿另一端速度」拉出渐变。旧版按拍段需先「转为按秒编辑」。已有曲线的段沿用原形状，新段默认线性。任一端触及 10–500 BPM 的限制时，两端一起停在可行边界。换到同段另一头仍可继续调速，换段、取消选择、切到对轨或重开工程会关闭开关。
   - 要移动变速点，点编辑栏左上角的位置标签，或右键关键帧。输入**展开小节**和小节内的拍偏移。反复段会注明原谱编号。偏移从 0 开始，6/8 拍的一拍按八分音符计算。点「上一小节线」「本小节开头」或「下一小节线」可将偏移归零，前后切换按展开顺序计算。
   - 绝对时间仅供预览。移动保留所有速度和曲线形状，可能改变后续对轨。检查本帧和后续关键帧分别提前或推迟多少，再点「应用」。首尾帧固定，不能重合或跨过邻帧。关键帧不支持横向拖动。
3. 例如，要从 120 渐快到 160，随后立刻回到 120，在原本 120 的段落中间加一帧，用点操作把左侧改成 160。要让后段保持 160，再选右侧，用段操作改成 160。
4. 按 `W` 进入对轨模式。单击小节线插入或选中关键帧，左右拖动对齐波形，右键可输入精确到毫秒的秒数。左右两侧分别按曲线选择默认操作，下一帧的时刻保持不变。若希望后段保持原速并随之平移，请在右侧选**不变**。第一小节线固定在零秒，要移动录音请拖动音频块。
5. 拖动时按 `Esc` 取消。用 `Ctrl+Z` 撤销，`Ctrl+Y` 重做。暂停时，`V` 指针模式下调速或改曲线会保留拍点。`W` 对轨模式下保留绝对时间，可以先在波形上找到鼓点，再把小节线拖到游标。撤销和重做沿用原操作的规则。上下拖动调速时，关键帧的横向位置保持不动。点操作和段操作的选择在指针模式换帧或换侧、对轨模式换小节线后恢复默认。
6. 在曲线预设旁选择固定模式，再用小图或时间轴调整曲线。无论是否开启等时调速，拖动手柄、切换或恢复预设都会保持起止时刻和相邻区间不变。点「试听」检查段内节奏。
   - **固定两端速度**为默认模式。拖动一个手柄，另一个自动补偿。只显示等时预设，线性段可选「线性」「两端缓」「中间缓」。
   - **固定起点速度**保留本段起速，自动调整末速。**固定终点速度**保留末速，自动调整起速。两个手柄可独立调整，还可以选「缓入」「缓出」。到达 10–500 BPM 的边界时限制拖动，超界预设置灰。
   - 切换模式本身不改速度或曲线。每段的模式随 `.s2v` 保存，切分后两段各自继承。关闭等时调速后，直接改速度或改成匀速会重新计时。对轨仍按原规则计时。若首段起速改变，开头预备拍也会跟着变。
7. 点击 **匀速** 可把变速段改成匀速。「补偿曲线形状」固定了另一端速度，此时「匀速」不可用。切到「补偿另一端速度」后，点击「匀速」会把两端设为本段的平均速度，保留原时长。关闭等时调速时，以选中的一侧为准。例如从 120 渐快到 160 的一段，选终点左侧就全段保持 160，选起点右侧就全段保持 120。按一次 `Ctrl+Z` 可以恢复原速度和曲线。
8. 左右浏览时间轴后，点击底部滚动条旁的 **回到游标** 可以找回播放位置，缩放保持不变。游标离开视野时按钮会亮起。在谱面上点击定位也会自动将离屏游标带回视野。

## 停留区间

暂停并定位到要等待的拍点，点「停留」。输入秒数、在时间轴上点选恢复位置，或输入拍数后按当前速度换算。实际保存的是时长，后续变速不会改变它。双击紫色区间可修改或删除。添加停留不会切分速度曲线，等时编辑只计算走谱时间。对轨时小节线表示恢复后的第一拍。

等待时录音继续，谱面停止，新音符在恢复时触发。可勾选等待提示，将指定拍数均分到这段时间，声画跟随曲中节拍器设置。时长变化会平移后续内容，可整体撤销。

## 自动对轨

在「工程」导入曲谱与录音，暂停并点击「自动对轨」。小节按展开后的演奏顺序编号。先选范围，再分析。确认应用前只改草稿，可以试听并核对各小节的平均走谱速度。

- **局部修正**适合一部分已经对好的工程。比如全曲 80 小节，输入第 41–80 小节后直接分析，前 40 小节、录音和第 41 小节的起点都会留在原位。若想重找第 41 小节的起点，从第 40 小节开始选。只修中间一段时，前后交界时刻都保持不变。
- **只演所选**会在草稿中跳过范围外的小节，保留选段内手动锁定的录音点，并关闭原有时间保护。点「重新分析」可重找首拍。点「恢复其余小节」可撤回这次截取和随后的核对，另有顺序调整时可在下方记录中分别撤回。
- 分析全曲或只演所选时，可以在同一份结果上切换录音位置。**录音不动**保留偏移和裁剪，谱面在开头停到首拍。**首拍对齐 0 秒**将录音和裁剪线一起平移，移除开头停留。工程 0 秒前仍可有预备拍和选择保留的谱前录音。确认前核对首拍对应的两个时间、偏移和谱尾剩余时长。
- 例如识别到首拍在录音第 82 秒，当前录音偏移为 −2 秒。选「录音不动」会在工程第 80 秒开始走谱。选「首拍对齐 0 秒」会将录音偏移改为 −82 秒。首拍若落在工程零点之前，可重新锁定首拍或选择移到零点。
- **锁定已有关键帧时刻**默认关闭。如果副歌入口等关键位置已经对准，打开后再分析，可固定已有关键帧和选段首尾的时刻，只重算其间的速度。锁定时录音也保持原位。

- 分析在本机运行。列表、谱面与波形沿用打开窗口时的演奏小节号，悬停小节号可看原谱位置和反复遍次。点「放大核对」可在同一窗口展开滚动谱与波形。「恢复布局」回到列表。
- **听曲谱**时，在谱面上方的乐器菜单点击轨名或复选框，可多选或全选。点旁边的「听本小节曲谱」，就能听到所选乐器演奏这一小节。自动选轨优先选择有音符的可见乐器。试听中切轨只更新谱面，下次听谱使用新选轨。未绑定音色的音轨只显示谱面。多轨时可以上下滚动或点「适应高度」。
- 较长或音轨较多的曲谱分段显示。点列表或「上一段谱面」「下一段谱面」可跳转。播放接近段末时会提前准备下一段，切换显示音轨不会改变分段。
- 右上角的**节拍器**默认关闭。打开后，听曲谱和听录音都带拍声，首拍有重音。录音只在有位置的小节打拍，未匹配处听谱仍按谱面打拍。点旁边的箭头可单独调整拍声音量。开关和音量在本次对轨中保留，关闭窗口后不影响工程。
- **听录音**时，波形上方的「从左沿听」和「从橙线听」播放同一条录音，起点分别是可见波形的左边缘和橙线。可暂停和继续。录音跨过画面右沿会继续播放，直到裁剪终点或文件结束。白线显示录音位置，谱面用绿色标出当前小节和拍位。蓝色是编辑目标，点「定位此节」才会把它切到正在听的小节。只有候选结果时，拍位标为估计。没有匹配的部分不显示推测的小节号。
- 在波形上拖动、滚轮滚动或双指滑动平移，捏合、按住 Ctrl 滚动或拖动缩放条可连续缩放。全曲总览始终显示整段录音，点选或拖动可快速跳转视野。手动平移时录音继续播放，勾选「跟随」回到白线。全曲视图减少小节线，放大后显示细拍。
- 点波形标出本小节第一拍，也可输入录音文件内的秒数。「从橙线听」核对后点「锁定起点并重算」。未匹配小节起点留空，仍可看谱取点。误点后，未匹配的小节可用「删除橙线」清空临时起点，已匹配的小节可用「还原橙线」回到上次分析的位置。两种操作都不触发重算，也不解除锁定。局部分析固定与相邻区间相接的位置。
- **开头或结尾**连续未匹配时，取消「锁定已有关键帧时刻」，将分析范围扩至相应曲端并重新分析。点「补齐开头」或「补齐结尾」，核对相邻参考小节，输入或拖动参考 BPM。波形和全曲总览的紫色虚线随之移动。核对位置和跳过范围后点「采用到草稿」。若实际补入了小节，谱面上方会出现「试听补齐开头」或「试听补齐结尾」，点它可从补入的第一个小节开始听录音。只有完全超出可用录音的整小节才会跳过，部分缺音的小节保留并标出缺少的秒数。
- **中间缺口**由两侧已定位小节的起点限定。选中缺口内任意一节，点「预览中段插线」。例如第 20–29 小节未匹配，第 19 到第 30 小节之间等分成 11 段，插入 10 根线。若已为第 20 小节标橙线，则保留该位置，在第 20 到第 30 小节之间插 9 根。可标多个橙线分段等分。橙色虚线表示固定参考，紫色虚线表示推算。请先核对是否存在重复或漏奏，再决定是否插线。
- 点列表上方的「缺口」按钮可跳到下一处，连续未匹配的小节算一处。取消试算可恢复之前的波形视野和跟随开关。点「采用到草稿」后，已补区间可按新速度试听，即使别处还有缺口。补齐和插线可从最近一次开始逐步撤回。
- 确认录音里确实没演这段时，点波形旁的**跳过第 6–8 小节**。选中这几节中的任意一节，按钮都会列出整处连续未匹配的小节。只想跳过其中一部分，可在**调整演奏顺序**里改起止小节。只跳过「未匹配」时保留其他录音位置，无需重新分析。左栏和谱面立即显示 5 → 9 和「已跳过 6–8」，可在接缝处直接撤回。
- 再演一段，或跳过的范围含有已定位、需核对或补齐的小节时，改完后手动点一次「重新分析」。选段包含首尾，再演的副本沿用来源编号，可选第几遍。「待重算」时仍可看谱、选轨、听谱和调整其他段。确认应用后才按新顺序连续编号。
- 重算后顺序记录仍在，包含补齐首尾时的跳过。点击记录可定位，点该行「撤回」可单独恢复。同一轮连续跳过未匹配段，撤回其中一处会保留其他小节的橙线和停留选择。若已重新分析，撤回最新调整会恢复调整前的草稿。撤回较早的改动会保留独立操作，先列出关联调整让你确认。「重置草稿」清除本次对轨的全部改动。
- 锁定起点或重新分析会替换推算结果。中途停止分析可保留原来的橙线。多出的录音可按变速处理或设置停留。处理完所有缺口与多余录音后，点「确认应用」一次写入工程，可一次撤销。原始曲谱和录音文件不变。
- 确认前检查连音、首尾、拍号、偏移和待处理区间。取消会放弃草稿，确认后可整体撤销。遇到编曲差异、自由速度、长尾音、短片段或全曲速度相差很大时，建议缩小范围、设锚点或使用手动对轨。当前以小节线为主，不能自动识别任意小节内的删节或重复。

## 工程保存与恢复

- 导入曲谱或示例即创建工程。用 `Ctrl+N` 新建、`Ctrl+O` 打开、`Ctrl+S` 保存、`Ctrl+Shift+S` 另存为。也可直接拖入 `.s2v`。标题中的星号表示有未保存的修改。
- 第 6 版 `.s2v` 内嵌原谱，保存画布、轨道、速度、停留、演奏顺序、录音对齐、混音、导出参数和范围。导出目录不写入工程。录音和自定义音源只存路径与内容指纹。换电脑时请一并带上这些文件，缺失时可单独定位或选目录搜索。
- 打开第 1 至 5 版会沿用原有计时和声音设置。旧版按拍计时的曲线可选择「转为按秒编辑」，保留两端时间和速度，段内拍点可能变化。无法等时转换时按钮置灰，原曲线仍可播放。首次覆盖旧工程时另留一份带旧版本号的文件。以后每次覆盖会把上次存档留在同目录的 `.s2v.bak` 中，需要时可复制并改名为新的 `.s2v`。
- 在「工程」设置自动恢复间隔。默认每分钟为有变化的工程写一份恢复副本，每个工程最多五份，未命名工程也适用。异常退出后可选择版本、打开原件或稍后处理。恢复副本不会覆盖正式文件，恢复后首次保存会询问路径。
- 如果编辑界面意外退出，点「重新载入」后可选择已有的自动恢复副本或最近工程。尚未应用的对轨草稿不会写入工程或恢复副本。提示框会显示本机诊断文件 `last-renderer-exit.json` 的位置。只保留最近一次的时间、原因、退出码、内存采样、对轨状态和选轨数，不记录曲谱名、录音名或文件内容，不上传。

## 声音与音源库

1. 在「声音」选择默认音源。只有原谱明确给出有效音色时才自动绑定。仅有乐器名、信息缺失或无法识别时，该轨暂不发声，点击「未绑定 · 选音色」手动指定。可跨库选音色、解除绑定或恢复自动。自动模式跟随谱内换音色，手动模式固定整轨。
2. 在「管理音源库」查看数量、名称、路径和状态，搜索并试听。用「打开库目录」复制 `.sf2` 或 `.sf3`，切回窗口后自动刷新，也可批量添加。默认目录为 `%LOCALAPPDATA%\Score2Video\SoundFonts`，便携模式使用程序旁的 `SoundFonts`。支持子目录和更换位置。「临时添加」仅在本工程中引用，之后可复制入库。
3. 隐藏谱表不影响声音。用 `M` 静音、`S` 独奏，可同时独奏多轨。双击音量滑块回到 0 dB。首次导入录音会关闭合成，保留分轨设置。要一起听，在时间轴重新开启合成。
4. 预备拍默认一整小节，曲中默认只显示拍灯。两者可独立设置画面、声音和音量。预备可按小节或拍数设置，复合拍可按三拍一组提示。时间轴的节拍声开关保留拍灯设置。
5. 无需导入曲谱。在「声音 → 预览同步微调」打开「独立节拍器校准」，工程会暂停，只有拍灯和拍声循环。先用每分钟 60 拍对照橙色第一拍和重音。声音比灯晚就调大，早就调小。可输入毫秒数或每次增减 10 毫秒，再换每分钟 90 或 120 拍复核。点「完成」或按 `Esc` 退出，工程保持暂停。
6. 微调只保存在本机。换设备可归零，负值最多抵消自动估计的延迟。蓝牙耳机可能在暂停后播完已收到的声音。校准后若只有录音和曲谱对不上，再检查波形和小节线。工程里的录音起始偏移和对轨会影响成片，预览微调不参与离线导出。

参见[第三阶段设计](docs/superpowers/specs/2026-12-19-phase3.md)和[验收记录](docs/superpowers/plans/2026-12-19-phase3-acceptance.md)。

## 代码结构

- `src/core/tempo` 负责拍点、秒数和小节的换算。界面读取时间图，拖动时从按下那一刻的基线生成编辑草稿。
- `src/renderer/src/store` 将工程读写、编辑历史、速度操作、音频操作和播放时钟分开。历史记录共享音频资源。`src/main` 负责工程写入、恢复和音源目录。
- `src/renderer/src/components` 将谱面排版、时间轴绘制和手势处理分开。播放时按音频设备时钟刷新画面。`src/core/audio` 生成演奏事件和音频块，后台线程负责实时合成。
- `src/core/video` 统一预览和成片的画布、排谱、时间范围与帧坐标。`src/main/export` 在独立进程逐块混音、逐帧编码，主进程只在任务成功后交付文件。

## 开发与验证指令

本机媒体测试需要 `ffmpeg` 和 `ffprobe` 在搜索路径中，也可用 `S2V_FFMPEG` 和 `S2V_FFPROBE` 指定可执行文件的绝对路径。在 Windows x64 上打包需使用 [Gyan 的完整构建](https://www.gyan.dev/ffmpeg/builds/)，把解压目录下的 `README.txt`、`LICENSE` 和 `bin` 文件夹保留在一起。初次打包需要联网获取构建工具，交付的程序可离线使用。

首次安装或拉取依赖变更后，请先运行 `pnpm install --frozen-lockfile`，再重新启动开发窗口。项目为 alphaTab 1.9.0 固定了[谱页销毁时释放字体订阅的修复](patches/@coderline__alphatab@1.9.0.patch)。升级依赖时请用桌面测试重新验证旧页回收。

```powershell
# 安装依赖（含 Electron 二进制）
pnpm install --frozen-lockfile

# 启动本地桌面开发环境
pnpm run dev

# 运行核心计算和编辑状态测试
pnpm test

# 启动桌面窗口，验证导入入口、示例谱面、滑块拖动和撤销重做后退出
pnpm run test:dev

# 构建并验证生产窗口、保存重开、混音和音频输出
pnpm run test:desktop

# 额外等待两次 30 秒自动恢复，模拟重启并检查原件保护
pnpm run test:recovery

# 类型检查与生产构建
pnpm run typecheck
pnpm run build

# 验证双击、短片和 96 小节长片同步
pnpm run test:launch
pnpm run test:export
pnpm run test:long

# 打包到 release，再解包并验证两个版本，不运行安装器
pnpm run dist:win
pnpm run test:packaged
```

## 项目许可

本项目的原创内容采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)。该协议对 Anthropic 及条款列出的相关主体设有授权限制。第三方依赖与随附素材沿用各自的许可。

## 开源致谢

- 离线绘制使用 `@napi-rs/canvas`，媒体编解码调用独立的 FFmpeg。打包目录的 `resources/licenses` 包含 FFmpeg 的许可、构建说明和修改过的 alphaTab 源文件。完整声明见软件左上角的「关于」。
- 乐谱解析与排版核心基于 [alphaTab](https://alphatab.net/)（`MPL-2.0` 开源许可），完整保留其原生渲染署名规范。
- 合成使用 `spessasynth_core`（Apache-2.0）。内置 [MuseScore General 0.2](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/) 随附[原始许可与采样致谢](src/renderer/public/builtin/MuseScore_General_LICENSE.txt)。

---
---

<a id="english"></a>

# Score2Video

A desktop application for rock bands and musicians to generate smooth horizontal-scrolling dynamic score videos with precision tempo curve editing and live-audio synchronization (targeting Windows 10 / 11 x64).

## Core Capabilities

- **Rock & Universal Score Support**: Imports `Guitar Pro` (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) and `MusicXML` (`.musicxml`, `.xml`, `.mxl`), automatically unrolling repeats and alternate endings while preserving original bar numbers.
- **Three-Stage Smooth Scrolling**: Stationary launch while the playhead moves to a configurable anchor ratio (default `25%`, adjustable `10%–50%`), locked-playhead cruising as the score scrolls smoothly left, and right-edge landing without jarring page flips.
- **Tempo Curves & Millisecond Live-Audio Sync**: Supports piecewise tempo keyframes, monotonic Cubic Bézier tempo ramps with lead-in audition, separated `[V]` pointer and `[W]` barline alignment tools, waveform visualization, and pre-0s audio toggle with start/end trim lines.
- **Offline export** renders full-screen video, transparent score strips and standalone backing tracks. Export a full song or a selection while continuing to edit.

## Windows installation and portable use

- Run `Score2Video-version-Setup-x64.exe` to install and register `.s2v` projects. Double-clicking opens a project in the existing window with a prompt for unsaved changes. If Windows has a different default, use Open with to select Score2Video.
- **Extract the entire** `Score2Video-version-Portable-x64.zip` **to a writable folder**, then run `Score2Video.exe`. Keep `portable.flag`, `Data` and `SoundFonts` alongside the executable. For upgrades, extract to a new folder and close the old version before moving data and banks. Keep separate copies of personal recordings and temporary banks.
- Both editions include the fonts, built-in bank and FFmpeg for offline use. Click the application name at the top left for version information and notices. Development builds are unsigned.

## Exporting video and backing tracks

1. Open a project and set its initial tempo. In Appearance, select tracks and staves and adjust scale, cursor, highlight, track labels and beat lights. The target pixels determine layout, independent of window size.
2. Press `Ctrl+E` or click Export. Choose video or audio and scrub the preview to check the selection. Auditioning leaves the project playhead in place. Choose 30 or 60 fps, landscape, portrait, 4K or custom even dimensions.
3. Choose the full project, a time range or a bar range. Drag the timeline handles or enter numbers. Time includes the start and excludes the end. Beat one is at zero, so use negative time for count-in and early audio. Bars are one-based and inclusive in playback order. A hold on a barline ends at the first beat of the next bar.
4. Choose project mix, synthesis only or recording only. Video also supports silence. Importing a recording initially turns off synthesis. Enable a source in the project before exporting it alone. Control count-in and song clicks independently. Turn both off for a clean backing track.
5. Review estimated size and duration, then choose a destination and start exporting. You can continue editing while the job renders the state at launch. Canceling or failing to encode removes temporary files. Open the result or its folder when complete.

| Use | Recommended output | Editing notes |
| --- | --- | --- |
| Practice video | Full-screen MP4, 1920×1080 at 60 fps by default, H.264 and AAC | MKV and MOV are also available |
| Overlay on a performance | WebM · VP9 Alpha by default, silent with optional Opus | Small files. Place the strip above the footage. Try MOV · PNG if the background appears black |
| Lossless transparent strip | MOV · PNG with optional PCM or AAC | Preserves the original colors and alpha in a single MOV file |
| Editing intermediate | MOV · ProRes 4444 with optional PCM or AAC | For workflows that require ProRes. Files are typically large |
| Separate backing track | 48 kHz, 24-bit stereo WAV | Choose the same range as the video and align the two file starts in the editor |

Transparent strips use compact height by default. Disable it for a full transparent canvas with bottom placement. Saved projects retain their format selection. The strip backdrop defaults to 70% opacity. Auto height reserves space for beat lights. Fixed height scales oversized notation down uniformly and shows a notice. Checkerboards and browsing controls stay out of the video.

During export, a background thread draws upcoming notation and reuses strokes at matching positions. The cursor, highlight and beat lights are still timed per frame. Progress may slow briefly for complex ties or dense multi-track scores. The dialog estimates file size from measured scrolling-score bitrates. Actual size varies with notation density and scrolling speed. The estimate does not cap the encoder's bitrate.

Before using a full render in Jianying or Premiere, check alpha and audio with a short clip in your installed version. Recording offsets affect the output. Local preview calibration only affects auditioning. Include any negative lead-in when positioning the first beat against footage.

See the [phase 4 design](docs/superpowers/specs/2026-12-30-phase4-design.md#english) and [export acceptance record](docs/superpowers/plans/2026-12-30-phase4.md#english).

## Importing a Score and Editing Tempo

1. Click **Import Score or Project File** in the center of the empty score area. Choose a Guitar Pro or MusicXML score to start a project or a `.s2v` file to resume one. The built-in example below it is available for practice.
2. Press `V` for the pointer. Select a keyframe’s left or right triangle, then drag vertically or type a tempo. **Point** changes the selected side. **Span** changes both ends of the adjacent constant-tempo segment. Clicking a curve selects the right side of its starting keyframe. Constant segments default to Span and ramps default to Point.
   - Once both endpoints are aligned, enable **Keep Duration** beside BPM. Enter a tempo or drag a triangle vertically. The default **Adjust Opposite Tempo** option adjusts the other endpoint to keep both endpoint times, neighboring segments and the curve shape intact. Beats within the segment may move. Four quarter notes at 120 BPM take two seconds. With a linear curve, setting the start to 100 gives an ending tempo of 140 and still takes two seconds.
   - Choose **Adjust Curve Shape** to preserve the opposite tempo as well. When you change a linear ramp from 100 → 140 to 90 → 140, the handles adjust automatically to keep the original two seconds. If the curve reaches its limit, the tempo stops at the boundary and a notice appears. The three curve lock modes still govern manual handle edits.
   - From constant tempo, first use Adjust Opposite Tempo to create a ramp. Legacy beat-based ramps need explicit conversion to elapsed time first. The segment reuses its saved curve or starts with a linear ramp. If either endpoint reaches the 10–500 BPM limits, both stop at the closest feasible pair. Switching ends within one segment keeps the option on. Changing segments, clearing the selection, switching to alignment or reopening the project turns it off.
   - To move a tempo change, click its position label in the editor or right-click the keyframe. Enter the **measure in playback order** and a beat offset from zero. Repeats show the original measure number as well. One beat in 6/8 is an eighth note. Previous Barline, Start of Measure and Next Barline reset the offset to zero and follow playback order.
   - Absolute times are read-only. Moving a keyframe preserves all tempos and curve shapes and may shift later alignments. Check the separate timing changes for this keyframe and later ones before clicking Apply. The first and last keyframes are fixed. Interior keyframes cannot cross or overlap neighbors or be dragged horizontally.
3. To accelerate from 120 to 160 and immediately return to 120, add a keyframe halfway through a passage at 120. Use Point to change its left side to 160. To continue at 160 instead, select its right side and use Span to set it to 160.
4. Press `W` for alignment. Click a barline to insert or select a keyframe, drag horizontally to match the waveform, or right-click to enter seconds with millisecond precision. Each side defaults to the operation for its own curve, keeping the next keyframe’s time fixed. Choose **Keep** on the right to shift the following music without changing its tempo. The first barline stays at zero. Drag the audio clip to move the recording.
5. Press `Esc` to cancel a drag. Undo with `Ctrl+Z` and redo with `Ctrl+Y`. When paused, tempo and curve edits in Pointer mode (`V`) keep the same beat. Alignment mode (`W`) keeps the same time. Find a drum hit on the waveform, then drag a barline to the playhead. Undo and redo follow the original edit’s rule. A tempo drag keeps the keyframe at the same horizontal position. Point and Span return to their defaults when switching keyframes or sides in Pointer mode or switching barlines in Alignment mode.
6. Choose a lock mode beside the curve presets and shape the ramp in the editor or timeline. Dragging handles, selecting presets and resetting the curve always preserve endpoint times and neighboring segments, even with Keep Duration off. Use Audition to check the timing inside the ramp.
   - **Lock both tempos** is the default. The other handle compensates as you drag. Only presets with the same duration appear. Linear ramps offer Linear, Gentle Ends and Gentle Middle.
   - **Lock starting tempo** keeps the starting tempo and adjusts the ending tempo. **Lock ending tempo** keeps the ending tempo and adjusts the starting tempo. Both allow independent handles and offer Ease In and Ease Out. Drags stop at the 10–500 BPM limits and unavailable presets are disabled.
   - Changing modes leaves the curve and tempos intact. Each segment saves its mode in the `.s2v` project. Splitting a segment gives each part its own copy. With Keep Duration off, direct tempo edits and flattening recalculate duration. Alignment follows its own timing rules. A new opening tempo also changes the count-in.
7. Click **Constant** to flatten a ramp. Adjust Curve Shape fixes the opposite tempo and disables Constant. Switch to Adjust Opposite Tempo to flatten both ends to the segment’s average tempo while preserving duration. With Keep Duration off, the selected side sets the tempo. For a ramp from 120 to 160, select the left side of the end keyframe for a steady 160 or the right side of the start keyframe for a steady 120. Press `Ctrl+Z` once to restore the original tempo and curve.
8. After panning, click **Return to Playhead** beside the timeline scrollbar to find the playhead at the current zoom. The button lights up when the playhead is off screen. Clicking the score to seek also brings an off-screen playhead back into view.

## Score holds

Pause at the desired beat and click Hold. Enter seconds, pick a resume point on the timeline, or convert a pulse count at the current tempo. The duration stays fixed when the tempo changes. Double-click the purple region to edit or delete it. Holds leave curves intact. Duration-preserving edits use moving time only. In alignment mode the barline marks the first beat after the hold.

The recording continues while notation waits. New notes sound on resumption. Optional pulses divide the hold evenly and follow the song metronome settings. Changing the duration shifts later material. Undo reverts the entire change.

## Automatic alignment

In Project, import the score and recording, pause and open Automatic Alignment. Measure numbers follow the expanded performance order. Choose a range, then analyze. Changes stay in the draft until you apply them. Audition the result and review each measure’s average tempo excluding holds.

- **Local correction** suits a partially aligned project. For an 80-measure piece, enter measures 41–80 and analyze directly. The first 40 measures, the recording and the start of measure 41 stay in place. To find a new start for measure 41, begin the selection at measure 40. A middle selection keeps both boundaries with the neighboring music.
- **Play selection only** skips the surrounding measures in the draft, keeps manual recording pins within the selection and turns off existing timing protection. Reanalyze to search for the first downbeat again. Restore other measures undoes this crop and subsequent review. After other order edits, use the history below to undo the skips separately.
- For the whole piece or the selection alone, switch between two placements on the same analysis. **Keep recording in place** retains the offset and trims and holds the score until the first downbeat. **Align first downbeat to zero** moves the recording and trim points together and removes the opening hold. A count-in and any retained audio before zero can still precede project zero. Check both downbeat times, the offset and any extra audio at the end before applying.
- For example, a downbeat at 82 seconds in the file with a recording offset of −2 seconds plays at project second 80 if the recording stays in place. Aligning it to zero sets the offset to −82 seconds. If a downbeat falls before project zero, pin it again or align it to zero.
- **Lock existing keyframe times** starts off. If you have already aligned important cues such as the chorus entrance, enable it before analysis to fix existing keyframe times and the ends of the selection. The app refits tempos between them and keeps the recording in place.

- Analysis runs locally. The list, score and waveform keep the performance numbers from when the dialog opened. Hover over a measure number for its source position and repeat pass. Expand the review to enlarge the scrolling score and waveform in the same window. Restore the layout to see the list again.
- **To hear the score**, click track names or checkboxes in the instrument menu above the notation to select one or more parts, or choose all. The adjacent score audition button plays the selected measure with those instruments. Automatic selection favors visible parts with notes. Changing tracks updates the notation while the current audition continues. The next score audition uses the new selection. Unassigned parts show notation without sound. Scroll vertically or fit the selected parts to the available height.
- Longer scores and scores with many tracks are displayed in sections. Use the list or the previous and next section buttons to jump. Playback prepares the next section in advance. Switching visible tracks preserves section boundaries.
- **To hear the recording**, use either play button above the waveform. Both play the same recording, starting at the left edge of the visible waveform or at the orange marker. Pause and resume as needed. Playback continues across the visible edge until the trim point or file end. The white line tracks the recording. Green shows the current measure and beat on the score. The blue editing target stays put until you choose to edit the playing measure. Partial results label beat positions as estimates and leave unmatched regions unnumbered.
- The **Metronome** in the upper right starts off. Turn it on for accented downbeats when auditioning the score or recording. Recording clicks follow located measures only. Score auditions still follow the notation in unmatched measures. Use the adjacent arrow to adjust click volume. The switch and level last for this session only and leave the project unchanged.
- Pan by dragging, scrolling or swiping with two fingers. Pinch, use Ctrl with the wheel or adjust the continuous zoom slider. Click or drag in the persistent full recording overview to reposition the detail view. Manual panning leaves playback running. Enable follow to return to the white line. The full view thins out barlines and zooming in reveals individual beats.
- Click the waveform at the first beat of the selected measure or enter seconds within the recording. Listen from the orange marker, then lock the start and recalculate. Unmatched measures start with a blank field. Delete the orange marker to clear a temporary point in an unmatched measure, or restore it to the last analyzed position in a matched measure. Both actions preserve pins without recalculating. Local alignment fixes boundaries shared with adjacent ranges.
- For **unmatched measures at either end**, unlock existing keyframe times, include that end in the range and run the analysis again. Choose to fill the beginning or end. Check the adjacent reference measure, then type or drag the reference BPM. Both waveforms show the predicted barlines as dashed purple lines. Check positions and skipped measures, then accept the fill into the draft. If at least one measure was filled, a shortcut above the score plays the recording from the first filled measure at that end. Only entire measures outside the usable recording are skipped. Partly recorded measures remain with their missing duration shown in seconds.
- An **interior gap** spans the starts of its two surrounding matches. Select any missing measure in the gap and preview interior barlines. If measures 20–29 are missing, starts 19 and 30 enclose eleven intervals and ten new lines. Mark start 20 in orange to keep it and insert only nine lines between 20 and 30. Add more orange markers to divide the gap into separate intervals. Orange dashed lines mark fixed references and purple dashed lines show estimates. Check for repeats or omissions before interpolating.
- The gap button above the list jumps to the next group of consecutive missing measures. Cancel a trial to restore the previous waveform view and follow setting. Once accepted into the draft, filled passages play at their new tempos even if other gaps remain. Undo fills and interpolations in reverse order.
- If the recording really omits measures 6–8, select any of those unmatched measures and click **Skip measures 6–8** beside the waveform. The button covers the entire consecutive gap. To skip only part of it, edit the range under **Adjust playback order**. Skipping only unmatched measures preserves the other recording positions without reanalysis. The list and score immediately show 5 → 9 and a skip marker. You can undo the skip at the seam.
- Reanalyze once after adding repeats or skipping a range that includes located measures, including those flagged for review or filled in. Both range ends are inclusive. Copies keep their source number and offer a pass selector. While reanalysis is pending, you can read the score, select parts, audition notation and change other passages. Applying the draft renumbers the result consecutively.
- Order history survives reanalysis and includes skips from edge fills. Click an entry to locate it or use its undo button. When you skip several unmatched passages in one analysis, undoing one keeps the other measures’ orange markers and hold decisions. After reanalysis, undoing the latest edit restores the draft from before that edit. Undoing an earlier edit keeps independent changes and asks you to review dependent edits first. Reset clears all edits from this alignment session.
- Pinning a start or rerunning analysis replaces estimates. Stopping analysis preserves earlier orange markers. Treat extra audio as a tempo change or a hold. After resolving all gaps and extra passages, confirm the draft as one undoable project edit. Original score and audio files remain unchanged.
- Check ties, boundaries, meters, offset and unresolved regions before applying. Cancel drops the draft. Undo reverts a confirmed proposal in one step. For arrangement differences, free timing, long releases, fragments or large tempo changes, narrow the range, add anchors or align manually. Detection focuses on barlines and cannot infer arbitrary cuts or repeats inside a bar.

## Projects and recovery

- Importing a score or example creates a project. Use `Ctrl+N` for New, `Ctrl+O` for Open, `Ctrl+S` for Save and `Ctrl+Shift+S` for Save As. You can also drop a `.s2v` file. An asterisk in the title indicates unsaved edits.
- Version 6 embeds the score and saves the canvas, tracks, tempo, holds, playback order, alignment, mix, export options and range. The destination folder stays out of the project. Recordings and custom banks are referenced by path and content fingerprint. Take these files with you when moving computers. Relink a file or search a folder if an asset is missing.
- Versions 1–5 keep their timing and audio behavior. Converting a legacy beat-based curve to elapsed time preserves both endpoint times and tempos. Interior beats may move. If the duration cannot be preserved, conversion is disabled and the original curve still plays. The first overwrite of an older project keeps a versioned copy. Subsequent saves keep the previous revision in a sibling `.s2v.bak` file. Copy it to a new `.s2v` filename to open it.
- Set the recovery interval in Project. By default, changes are backed up once a minute, with up to five copies per project, including unnamed projects. After an interruption, pick a revision, open the original or defer. Recovery keeps the original intact and asks for a destination on the next save.
- If the editor process exits unexpectedly, choose Reload to access existing recovery copies and recent projects. Unapplied alignment drafts are excluded from saves and recovery. The prompt shows the location of `last-renderer-exit.json`. Only the latest time, reason, exit code, memory sample, alignment state and selected track count are kept locally. No score names, recording names or file content are collected or uploaded.

## Sound and banks

1. Choose a default bank in Sound. Only explicit, valid programs are assigned automatically. A name alone, missing information or invalid data leaves the track silent. Use the unassigned voice picker to select a preset manually. Assign across banks, clear an assignment or restore automatic mode. Automatic voices follow program changes and manual voices stay fixed.
2. The bank manager shows counts, names, locations and status. Search and preview presets. Open the library directory to copy in `.sf2` or `.sf3` files. Returning to the app refreshes the list. Bulk import is also available. The default is `%LOCALAPPDATA%\Score2Video\SoundFonts`, or `SoundFonts` beside the portable executable. Subdirectories and custom locations are supported. Temporary banks are referenced only by the current project and can be copied into the library later.
3. Hidden staves remain audible. Use `M` to mute and `S` to solo one or more tracks. Double-click a gain slider to reset to 0 dB. The first recording import turns synthesis off and keeps the mix. Re-enable synthesis in the timeline to hear both.
4. The count-in defaults to a full bar and the song defaults to visual beats. Set visuals, clicks and levels independently. Choose bars or beats for the count-in and optional groups of three for compound meters. The timeline click switch preserves the visual setting.
5. With or without a score, open the standalone metronome under Sound → Preview Sync. Project playback pauses while the lights and clicks loop on their own. Start at 60 BPM and compare the orange first beat with the accent. Increase the adjustment if sound is late and decrease it if sound is early. Enter milliseconds or use the 10 ms buttons, then check again at 90 or 120 BPM. Click Done or press `Esc` to exit. The project stays paused.
6. The adjustment is local. Reset it when switching devices. Negative values can cancel up to the estimated latency. Bluetooth headphones may play buffered sound after pausing. If only the recording and score disagree after calibration, compare the waveform with the barlines. Recording offsets and alignment affect the finished video. Preview adjustments are excluded from offline export.

See the [phase 3 design](docs/superpowers/specs/2026-12-19-phase3.md#english) and [acceptance record](docs/superpowers/plans/2026-12-19-phase3-acceptance.md#english).

## Code Structure

- `src/core/tempo` converts between beats, seconds, and measures. Views read a tempo map. Each drag preview starts from the map at pointer down.
- `src/renderer/src/store` separates project I/O, history, tempo edits, audio edits, and playback. History shares audio assets. `src/main` manages writes, recovery and bank indexing.
- `src/renderer/src/components` separates score layout, timeline drawing, and gestures. Preview frames follow the audio clock. `src/core/audio` generates events and audio blocks, with real-time synthesis running in a worker.
- `src/core/video` shares the canvas, layout, ranges and frame coordinates across preview and export. `src/main/export` mixes blocks and encodes frames in an isolated process. The main process delivers the file only after success.

## Development Commands

Local media tests require `ffmpeg` and `ffprobe` on PATH or absolute paths in `S2V_FFMPEG` and `S2V_FFPROBE`. Packaging on Windows x64 expects the [Gyan full build](https://www.gyan.dev/ffmpeg/builds/) with `README.txt`, `LICENSE` and the `bin` folder together in the extracted directory. The first build downloads packaging tools. The resulting application works offline.

On first setup or after pulling dependency changes, run `pnpm install --frozen-lockfile` and restart the development window. The project pins a [font subscription cleanup fix](patches/@coderline__alphatab@1.9.0.patch) for alphaTab 1.9.0. When upgrading, run the desktop tests to verify old pages are collectible.

```powershell
# Install dependencies (including Electron binary)
pnpm install --frozen-lockfile

# Launch local desktop dev environment
pnpm run dev

# Test core calculations and editor state
pnpm test

# Launch the desktop window, verify import, demo rendering, slider dragging, undo and redo, then exit
pnpm run test:dev

# Build and verify production UI, save and reopen, mixing and audio output
pnpm run test:desktop

# Wait through two 30-second recovery cycles and check originals after reload
pnpm run test:recovery

# Type-check and build production bundles
pnpm run typecheck
pnpm run build

# Verify file launches, short exports and a 96-bar sync run
pnpm run test:launch
pnpm run test:export
pnpm run test:long

# Build into release and verify both payloads without running the installer
pnpm run dist:win
pnpm run test:packaged
```

## Project license

Original work in this project is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). It excludes Anthropic and the related parties specified in the license. Third-party dependencies and bundled assets retain their respective licenses.

## Open-Source Attributions

- Offline rendering uses `@napi-rs/canvas` and invokes FFmpeg as a separate process. The packaged `resources/licenses` folder contains FFmpeg licensing and build information and the modified alphaTab source file. See About at the top left for notices.
- Score parsing and notation engraving powered by [alphaTab](https://alphatab.net/) (`MPL-2.0`), preserving its native attribution notice untouched.
- Synthesis uses `spessasynth_core` (Apache-2.0). The bundled [MuseScore General 0.2](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/) includes the [original license and sample credits](src/renderer/public/builtin/MuseScore_General_LICENSE.txt).
