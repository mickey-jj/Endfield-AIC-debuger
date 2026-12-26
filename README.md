# AIC 工业调试台

用 TypeScript、React 和 PixiJS 编辑《明日方舟：终末地》的工业蓝图，由本机 Scala 3 + Cats Effect 服务调用 dense 编译器和仿真内核。主画布使用 Schema 7，内置 19 张公开产线、40 张物流测试图、386 张单元与变体、39 种终端产物的 156 个自建方案、四种首墩完整产线工况和一张可直接运行的三线示例。

## 启动

Windows x64 下双击根目录 [AICDebugger.exe](AICDebugger.exe)。独立窗口使用系统 WebView2 Runtime，由桌面进程启动 Java 22 和 Scala 本地服务，关闭程序时结束该服务。随包保留 AICDebugger.exe.config、runtime/desktop、runtime/studio.jar、runtime/lib 和 dist。无需 Godot、Node.js 或外部浏览器。

也可使用 PowerShell 启动。

```powershell
.\run.ps1
.\run.ps1 -Port 8788 -NoBrowser
.\run.ps1 -Java 'C:\path\to\jdk-22\bin\java.exe'
```

默认端口 18790。第一条和第三条打开桌面窗口。第二条的 `-NoBrowser` 只启动本机服务，供开发测试，按 Ctrl+C 停止。桌面程序需要 WebGL。旧版浏览器草稿和桌面程序、不同端口之间均独立存储，迁移请使用 JSON 导出与导入。

首次从源码构建需 Node.js 24 和 npm。缺少 dist 时启动脚本会执行构建，依赖未安装时先执行 npm ci。修改源码后使用 `.\run.ps1 -Build`。桌面宿主可用 `.\desktop\build.ps1` 单独重建，需要 .NET Framework 4.8，首次会从 NuGet 获取指定版本 WebView2 SDK 并核对摘要。旧 Godot 客户端保留在 `godot/`，如果需要对照旧行为，使用 `.\run-godot.ps1` 与原来的 `runtime/aic-debugger.jar`。

## 第一次使用

![三线精炼与粉碎工作台](docs/workbench.png)

1. 首次进入默认打开武陵核心基地的「三线精炼与粉碎」。点运行仿真，观察设备与传送带的库存变化。默认计算 30 秒，收到帧后按 5× 自动播放。右上角显示计算进度和已到达帧数，底部是独立的回放游标。可暂停、逐拍、追到最新帧或点击「跟随实时」。
2. 点击设备，右侧在配置和运行状态之间切换。点击「内部」查看物品库、内部槽位、加工进度和端口连线。选中精炼炉切换液体模式，检查新增管口和专用配方。切换模式会提示重置该设备配置，原有线路保留供检查。
3. 左上角下拉菜单切换或创建基地，基地自动保存在本机。每个基地保留一个协议核心，允许移动和旋转。选中核心可进入「基地统计」。蓝图库可选区域新建独立蓝图。可从 JSON 导入 Schema 6、7。Schema 1 经 Scala 尝试转换，缺少映射时保留当前工程并给出错误。转换不会把旧图供电时间表直接移植到新图。
4. Z 打开制造目录，四个分类共用搜索和滚动条。选择设备后点击放置。用传送带或管道工具从输出口所在格拖到输入口所在格。使用对应工具单击已有线路可原地反向，拖过已有同类线路可改线，保留原格 ID。画布上的黄色标记为传送带，蓝色为管道。点击闪电查看供电范围。
5. 点击「产线概览」查看物理连接、运输次数、需求功率、供电和首次输出等待拍号。点击条目定位。仓库近一分钟产耗在统计窗口就绪后显示。
6. 点顶部保存按钮保存整个草稿。Ctrl+S 在有选区时保存局部模块。F1 打开蓝图库，支持新建、改名、移除文件夹和移动蓝图。删除文件夹保留内容。每行都有「摆放」和「独立调试」，在调试层点「摆放到上层」可部署调试后的副本。

| 快捷键 | 操作 |
| --- | --- |
| 左键、右键拖、Ctrl+左拖、M、X、Shift | 单击选中，双击打开内部；左拖/右键拖/中键拖平移画布；Ctrl+左拖移动设备，M 移动选中，X 框选，Shift 追加或连放 |
| Z、1–6、I / 中键 | 展开制造目录、使用快捷槽（悬停按数字或右键固定，快捷槽右键清空）、吸管吸取悬停设备及朝向 |
| E、Q、R、Tab、Alt | 传送带、管道、旋转设备或改变转弯方向、切换设备模式、短按 Alt 开关画布信息透视 |
| F、Delete、Ctrl+C、Ctrl+V | 收纳、删除、复制后放置、再次粘贴 |
| F1、F2、F9、F10、F11、? | 蓝图库、物流分层、实验室、工业简报、全屏、操作与快捷键速查 |
| Home、Ctrl+R、滚轮 | 全图、旋转视角（点指北针回正）、缩放 |
| Ctrl+A、Ctrl+S、Ctrl+Z、Ctrl+Y | 全选、保存选区或完整草稿、撤销、重做 |
| 空格、, / .、Esc、右键短按 | 播放暂停、逐拍后退/前进、关闭或退出、取消放置 |

![独立桌面程序接收帧并播放](docs/studio-dense.png)

### 终端蓝图自建

F1 → 蓝图自建。按产物、原料或物品 ID 搜索，在四档方案之间切换，比较实际外接矩形、取货口数、功耗和物流布局。亮黄色标出末机，绿色标出主产物出口，粉色标出转产设备、分流点和分支出口。点击「独立调试」打开副本，再运行仿真。防爆版点「满仓压测」后，在成品库存 90,000 件的独立副本中启动回放。等积压传回分流器后，查看分支产物库存或储液罐。返回上层恢复原工程。

- 最小实现保留能从空机启动并实际入仓的基础链，允许末机等料。满速省地先比较面积，满速省口先比较取货口数。满速防爆让主线优先吃料。当主产物满仓且末机缓存和线路堵满后，分流器才把前置品送入仓库，或把原料送进另一台机器加工。主线恢复进料时优先供给主线。分支也满时会再次回堵。各档按候选排序，有些产物会选中同一布局。
- 单种进料初始库存 90,000 件，取货口按槽位绑定共享仓。38 种只取矿、植物、息壤及农牧原料。高容武陵电池另从一个口取一次转化所得的衡息壤。水、沉积酸由泵提供，气泵配独立气矿。
- 用「摆放」部署时沿用目标工程库存，需接好存取线、调整外圈泵和矿点，并检查基地边界与上限。独立蓝图不含协议核心、存取线和基地地形，面积只计图内实体。详见[各产物蓝图、验证范围与限制](docs/终端蓝图.md)。

### 气矿与外圈

在允许采气的基地点底栏「气矿」。放置独立矿点后选择惰气或息壤气，用滑条或数字设置每分钟采集量，0 停供。再放气泵覆盖矿点，接管道和储气罐。Alt 单击泵下的矿点可修改气种。泵可以覆盖矿点速率，也可以点「跟随矿点」撤销覆盖。复制整套时框选泵和矿点。单机隔离会带上被覆盖的矿点。

Schema 7 用 `aic_gas_vent` 实体保存矿点。旧 GasVent 转换时随布局镜像，保留设备覆盖值。运行按覆盖确定气种，手选配方不产生气体。基地运行和合规检查都要求符合基地、区域、内外圈、距离、数量及连通规则。边缘吸附作用于摆放预览。局部图可缺基地和矿点，未覆盖的泵不产气。

### 调试流程

- **合规**　基地内持续检查占格、界限、核心数量及存取线连通性。武陵基段至少共边一格接通源桩，取货口背面至少一格贴源桩或有效基段，存货口背面至少一格贴有效基段。四号谷地使用内置外环。允许先搭建未接通的结构，红框提示问题，点「合规」检查，基地运行前阻止提交无效布局。蓝图和隔离副本允许缺少设施上下文。
- **独立调试**　最多 8 层。返回恢复上层编辑历史、选区、已完成的回放和游标。进入下一层会停止尚在计算的任务。部署副本到基地会保留目标基地的核心。未保存的调试层只在本次会话中存在。
- **首墩**　F1 搜索「首墩」进入独立调试，或在 F9 的首墩页打开。四种工况使用同一份 773 实体蓝图，包含原料合成、液体提纯、拆解、灌装、九组外围消纳和无线回仓。正常与全仓满载各跑 630 秒，反堵与自动清空恢复各跑 150 秒。清水和沉积酸由泵供给，245 种有限仓储物料每种上限 90,000。蓝图用展开布局重建物流关系，超出首墩实机 50 × 50 地块。[工况与边界](docs/首墩实机复刻.md)

- **仓库与矿产**　画布左上角「仓库」可搜索物品，设置每种物品的初始库存（0 至 90,000 件）和矿石每分钟的外部产量（0 至 100,000）。勾选绑定可将已指定物品的无限或未绑定取货口改为从共享仓取货。应用后重新运行，Ctrl+Z 可撤销。回放中的设备槽位仍只读。气体矿点在画布上单独编辑。
- **仓库数据**　Schema 7 顶层扩展 aicWarehouse.stock 和 rates 随工程保存，ReplayIndustrialMessage 交给 DenseNativeRunAssembly 处理。显式库存覆盖首墩满仓预设。外部矿按累计应产整数逐拍投放，满仓时超额不补发。多基地联调副本逐项相加，分别按库存和产量上限截断。未配置的旧图保持原行为。
- **选区**　X 框选后点「自动分析」查看紧凑度、需求功率、指定配方的理论净产耗和跨界连接。隔离调试使用独立副本，保留覆盖选中设备的供电设施，给可推断的输入补调试源，给输出补回收口。「选区调试」中的「合成供料」按每分钟一批设置 0 至 120 件，0 关闭输入，混带、未知物料和端点冲突可能保留空口。退出隔离可恢复先前的全图结果。
- **全程分析**　F10 查看每种物品的实际产量和每条配方的理论值、通道活动时间占比、缺料、等待输出和断电。故障按首发拍排序，可点设备或同拍上下游节点回看。物流按实际吞吐与额定能力之比排序，达到 95% 标出瓶颈候选。仓库预测按至少一分钟的净库存变化外推。曲线单独展示游标附近区间。
- **实录对比**　完整运行结束后选择设备或框选，展开右侧底部「选区调试」并点击「实录对比」。也可 F10 选择「全图对比」。B 层只展示待改部分，保留外部装置并以相同初始条件、供电计划和时长重新运行。更改方向、配方或布局后再点「运行仿真」。对比产量、利用率、堵塞台秒、额定用电量及实际跨界物流。展开「逐拍边界」可查看当拍物料、数量、方向、供电和相邻满格，点击首个变化回看。反馈会随改图而变化，无通过记录不能证明外部拒收。返回上层恢复 A 的历史和回放。
- **多基地联调**　在左上角基地菜单选择「全部联调」，也可在蓝图库勾选至少两个本机草稿。副本之间留出间距，用独立实体 ID 和同一 dense 时钟仿真，保留仓库槽位绑定。左下角可跳转基地。联调副本不会反写各草稿，忽略库存的取货口不受共享库存限制。
- **地区报告**　F9 查看预设的武陵七基地。可改期初库存，按基地顺序结转共享仓。每基地可选 2 至 536870911 秒。共享仓曲线为累计结转时间，基地回看为该基地局部时间。产耗统计按末段一分钟汇总。点击瓶颈跳到所在基地的最近采样时刻。默认地区接口和旧首墩分组试算是一次性响应。
- **案例**　F9 → 模块与赤石科技，可阅读 6 套配平模块、7 套赤石科技案例的原理、观察要点和用途。10× 与 100× 演示在副本中补充设备间连接、供电设施、供料和案例中的断电计划。打开原图、部署原图保留转换结果。旧版配平指标未逐一复核。

![赤石科技](docs/studio-lab.png)

![精炼炉选区原样运行与逐拍对比](docs/trial-comparison.png)

### 设备和回放

![精炼炉内部的初始物料与端口](docs/furnace.png)

1. 打开「内部」后，在左侧搜索物品名称或 ID。可切换全部、固体、液体和气体。装液瓶图标用瓶身与内容物组合，优质作物用星标区分。
2. 底部滑条可选 0 至当前选中格的容量。拖动物品到输入格，或点击目标格后按「放入选中格」。拖回物品库或按「取出」减去同样的数量。0 不改变库存，放入和取出受剩余空间和已有数量限制。每次操作只改动目标格。输出格只展示，需预设产物时使用外侧配置栏。
3. 有仿真结果时默认打开「回放状态」，槽位只读。切换至「初始配置」再拖放，修改后旧回放会清除。Esc 关闭内部窗口，Ctrl+Z 可撤销。纯物流端口和无可编辑输入格的设备沿用专用设置。操作系统开启减少动态效果时停用界面过渡。

![协议储存箱的端口和第 3 秒库存](docs/storage.png)

- 设备能力来自 dense 目录。生产设备通过 `Producer` 标签识别。显示面板读取 `inspectors`，端口关联读取 `portStorageBindings`，旋转吸附与物流重叠读取 `placementBehaviors`。设备定义和旋转共同决定占地与世界端口。
- 协议储存箱默认有 6 个独立的 50 容量格。初态和回放都逐格展示。转仓是独立开关。储液罐与储气罐分别过滤液体和气体，取货口可指定物品、共享仓绑定与调试用忽略库存。存货口通过入带收货。
- 暗管出口可指定入口或断开。混合池按输出端口过滤，重建供料口三个入口分别设置准入和限速。净水节点可按进水或手动输出。明晦炉按实际投影通道选明域或晦域，内部消耗配方不出现在投影选择中。运行状态查看当拍有效优先组、运输物料、限流计数、消耗槽读数和生长进度。
- 主画布按 IndustrialPlanner 的 factorio-dense 标准每秒 4 拍推进，逐拍保留 0 到终拍。通用引擎的 20 拍/秒使用另一套时钟。输入拍号可精确跳转，播放器倍率只改变播放速度。断电与恢复时刻随蓝图保存。
- 支持 1 至 536870911 秒，保证总拍号小于 Int.MaxValue。十天对应 3456000 拍。Web Worker 校验并分块压缩逐拍差量，界面只保留当前和预读区间。简报曲线与峰值按当前区间显示，首次等待在整段流上记录。点击停止仿真会中止请求并清除部分结果。耗时与压缩存储随图大小和拍数增长，输入上限不代表本机可存储同样长的完整回放。
- 这套工具围绕 dense 仿真调试。没有覆盖全部游戏地形、基地边界、建设解锁与吸附限制。目录和历史资料见 [工业教学存档](docs/warfarin-wiki/index.md)、[设备存档](docs/warfarin-wiki/facilities/facilities-index.md)、[工业教程](docs/end-wiki/工业教程.md)。既有 [仿真重构记录](docs/工业仿真重构.md) 的旧入口描述仅供追溯。

## 工程结构

```text
desktop/                          WinForms + WebView2 宿主和构建脚本
frontend/
  index.html
  vite.config.mjs                  构建、资源及蓝图清单
  src/
    main.tsx                       应用入口
    api/                           HTTP、流解码和 Zod 契约
    apis/{simulation,presets,workspace,shoudun}/
    pages/workbench/               / 画布、目录、详情、库、回放与实验室
backend/src/main/
  resources/dense-static-catalog.json
  scala/services/
    system/                        Main、HTTP 解码、静态文件和旧 LocalMain
    registry/                      旧图目录与兼容资料
    blueprint/                     旧布局检查
    simulation/                    Schema 转换、回放消息与 dense 纯计算
    selection/                     旧版选区接口
    presets/                       旧模块和实验案例
    workspace/                     地区模板、诊断与共享仓
    shoudun/                       首墩专用场景
godot/                             旧工作台、随附图像、中文名称和样例
tools/                             构建和验证
  terminal/                        原料产线模块、布线、布局搜索与候选参数
runtime/                           运行包与依赖
```

所有页面区域由根路由 `/` 承载。数据在内存中计算，无数据库表。前端业务请求类与 Scala Message 同名，由公共层去掉 Message 后缀并小写生成 `/api/` 路径。

| 页面区域 | 请求类与同名 Scala 消息 | 方法 | 计算或数据 |
| --- | --- | --- | --- |
| 启动、目录、详情 | GetDenseCatalogMessage | GET | DenseSimulation.catalog |
| 蓝图库、TerminalBuilder 自建蓝图 | NormalizeIndustrialBlueprintMessage | POST | DenseTopologyCompiler.decodeBlueprint |
| 自建满仓压测 | ReplayIndustrialMessage | POST | 在独立副本设置成品库存与压测时长，按蓝图中的物流优先级触发分支 |
| 旧图和案例导入 | ImportLayoutMessage | POST | DenseCanvasDocument.convert |
| 仓库与矿产、基地联调副本、首墩蓝图、画布、选区、设备回放、全程分析与实录对比 | ReplayIndustrialMessage | POST | DenseNativeRunAssembly → DenseSimulation.fold |
| 实验室案例 | GetPresetsMessage | GET | BuiltInPresets |
| 默认基地 | GetWorkspaceDefaultsMessage | GET | WorkspaceDefaults |
| 地区诊断 | DiagnoseWorkspaceMessage | POST | WorkspaceSimulation.diagnose |
| 多基地运行 | SimulateWorkspaceMessage | POST | WorkspaceSimulation.simulate |
| 首墩旧版分组试算 | SimulateShoudunMessage | POST | ShoudunSimulation |

主画布响应为 `application/x-ndjson`。默认顺序为 `prepared → frame … → complete`，客户端传 `compact: true` 时从第二帧开始发送 `delta`，只有 devices 省略未变设备，失败为 `rejected` 或 HTTP/传输错误。只有帧序、版本、末拍与累计运输数一致的完成记录才能结束仿真。基地传 strictBase，调试记录传 diagnostics 请求真实产耗提交和编译后的优先级。大图开启 intern，在同一帧里用 aliases 引用相同快照，客户端先还原引用再应用设备差量。每个压缩块保留独立首帧，取消时终止读取和解压。请求体上限 4 MiB。旧客户端的 LocalMain 与文件进度协议不参与 Web 启动。

## 构建和验证

```powershell
npm ci
npm run build
npx playwright install chromium
.\run.ps1 -Verify -Port 8789
```

`-Verify` 重建前端，启动临时服务，运行单元、仓储接口、联调、Chromium 交互和独立桌面验收，完成后关闭临时服务。已有运行中的工作台时可以分开运行以下命令。

```powershell
$env:AIC_URL = 'http://127.0.0.1:18790'
npm run typecheck
npm test
npm run test:storage
npm run test:studio
npm run test:shoudun
npm run test:bases
npm run test:ui
npm run test:library
npm run test:terminal
npm run test:terminal:ui
npm run test:resources
npm run test:analysis
npm run test:experiment
npm run test:special
npm run test:full
npm run test:long
npm run test:large
```

`npm run search:terminal` 用固定配方目录枚举布局并更新 `tools/terminal/plans.json`。调整产线模块后先搜索，再构建。普通 `npm run build` 直接复现入选参数，生成独立的 Schema 7 文件和预览图。`test:terminal` 验收 196 个真实 HTTP 工况，含 39 项满仓转产及 1 项连续回放中取货恢复，`test:terminal:ui` 用 Chromium 核验搜索、切档、满仓压测及返回。

`test:shoudun` 在本地从 vendor 构建 IndustrialPlanner 对照，逐拍核对完整产线四种工况共 6,244 帧。另保留旧汇流器夹具与专用分组场景的回归。`test:bases` 验证核心、合规、联调、文件夹、调试栈和实际摆放。`node tools/measure-replay.mjs` 观察首墩计算期间的动画回调与播放进度。另可执行 `npm run test:long` 通过 HTTP 对单个供电桩逐条验收十天的流。

`test:storage` 直接向 Scala 服务发送蓝图并核对逐帧结果，覆盖混存、跨槽、满载、转仓、实际断电与恢复、仓库存取口、储液和储气。浏览器测试使用独立浏览器上下文。图库测试逐张归一化并仿真 1 秒，不等价于游戏实测或完整长时对照。

新增功能的独立验收和模型边界见 [P0 / P1 验收](docs/P0-P1验收.md)。四组 resources、analysis、experiment、special 已接入 -Verify。test:full 从随附 IndustrialPlanner 构建对照，逐帧核对 19 张公开图各 210 秒、40 张夹具各 120 秒。test:large 用 678 实体的天王坪公开图测试 600 秒，测量首帧、吞吐、主页面 JS 堆和寻拍。耗时较长的三组单独执行。

重新打包后端时先停止本机工作台。使用 JDK 22、sbt 和项目锁定的 Scala 版本，从根目录运行以下命令。

```powershell
Push-Location backend
sbt "Compile / packageBin"
Pop-Location
Copy-Item -LiteralPath backend/target/scala-3.9.0/aic-debugger_3-0.1.0.jar -Destination runtime/studio.jar
```

如变更依赖，需要同步更新 `runtime/lib/`。Web 构建从随附的 IndustrialPlanner 中文词条补全物品名。静态目录的上游生成脚本保留为 `npm run build:catalog`，普通 Web 构建不会重写仿真目录。引用的上游工程及许可见 [IndustrialPlanner](vendor/IndustrialPlanner/LICENSE) 和 [随包许可](runtime/INDUSTRIALPLANNER-LICENSE.txt)。
