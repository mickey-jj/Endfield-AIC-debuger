# AIC 工业调试台协作规则

本文件适用于该项目目录。结合上级 BAIcode 的 AGENTS.md 和课程要求使用。与用户沟通使用中文，先确认本次任务范围和当前源码。保留工作区已有数据、用户蓝图和静态资产。

## 运行入口

- 默认入口为 AICDebugger.exe，桌面宿主在 desktop/，WebView2 运行 `frontend/` 下的 TypeScript strict、React、PixiJS 和 Tailwind。执行 `.\run.ps1`，本机 Web 服务使用 `services.system.api.Main`、`runtime/studio.jar` 和 `runtime/lib/*`。前端构建使用 `npm run build`。
- `run-godot.ps1`、`godot/ui`、`LocalMain`、`runtime/aic-debugger.jar` 是旧客户端路径。除非任务涉及兼容，避免向旧工作台添加功能。旧版存档和文档可能与当前实现不同。
- 保留 `godot/assets/game`、`godot/industrial`、`godot/data`。新版构建仍引用这些目录中的图像、名称、样例和兼容数据。不得将 .local、用户导出或私有路径打进 dist。
- 修改后端后重新编译、打包并测试正在运行的服务。README 中记录了构建和验证命令。核对 classpath，用默认启动器跑一次，避免仅验证旧 JAR。

## 规则来源和数据模型

1. 官方说明和游戏教学用于查证交互。参考本地 `docs/end-wiki/工业教程.md`、`docs/warfarin-wiki/` 的教程、设施页和结构化数据。Wiki 是资料存档。上游对照通过只说明实现对齐。未经实机证实的细节在会话中明确说明为仿真模型假设，不在游戏界面添加假设标签。
2. 新编辑器使用 Schema 7。打开、保存、复制、删除、旋转及模式切换都要保持稳定实体 ID、放置顺序、端点关系和扩展字段。导入失败保留当前工程。旧布局通过 ImportLayoutMessage 转换，缺少映射时明确报告。
3. 运行目录来自 Scala 的 GetDenseCatalogMessage。Zod 要保留 `inspectors`、`portStorageBindings`、`placementBehaviors`、物料域、配方通道、槽位和未识别的扩展信息。前端清单仅用于名称、图像与图库。不要在前端复制仿真算法。
4. 生产能力依照定义标签与面板声明判断。禁止用 recipeChannels 存在或数量认定生产机器。warehouse_submit 是储存箱内部转仓机制。取货口不显示产速或机器缓存，存货口区分接收与生产，储液罐、储气罐分别过滤相态。储存箱默认 6 个独立格，每格 50，禁止按物品 ID 合并槽位。
5. 端口坐标、介质、输入输出、朝向、槽位绑定都从当前模式的定义推导。切模式刷新可见端口和可用配置。保留用户检查旧线路的机会。运行状态来自同一帧的槽位、通道、预留、供电和运输记录。
6. 「设备内部」仅展示槽位、物流方向、内部机制和物品图示，不放设备模型。按 slot-config 和端口绑定确定可编辑输入。全物品搜索需保留中文名、ID 和相态。滑条与拖放只修改初始状态，覆盖零值、容量上限、取出、介质不符、回放只读和撤销的验收。界面动效应遵循系统减少动态效果设置。
7. 保持 dense 核心与界面解耦。未经要求不要更改内核、上游参考代码、基线或已有图纸来让测试通过。

## 桌面和调试流程

- 保持大画布默认无常驻侧栏。Z 打开制造目录，F 收纳，Home 全图，Ctrl+R 只旋转视角。对照 Godot 的 workbench.gd 和上级基建截图核实映射。
- 桌面窗口由 AICDebugger.exe 管理本机服务，关闭只结束当前实例启动的进程。独立桌面验证使用单独数据目录。运行时不依赖 PowerShell 或系统浏览器。
- 主图计算和回放游标分离。须实测 busy 时收到多帧且播放游标在推进，计算完成不可强行跳到末拍。保留停止、跟随、拖动和拒绝路径。
- 隔离调试、案例演示和跨基地联调只改副本。区分同一时钟的草稿联调与默认地区接口的顺序结转。检查副本实际发生运输，导入成功不足以证明运行正常。
- 每个可编辑基地始终保留一个协议核心。合规检查与运行前检查共用基地规则，检查存取口背面、有效基段到源桩的共边路径。独立蓝图允许局部结构，最多叠放 8 个调试层。返回时恢复父层的历史和已完成回放。
- 贴图按原比例缩放、透明边界修正。检查仓库口、传送弯道、管道和非方形设备在旋转后的显示与命中。

## 代码组织

- `frontend/src/pages/workbench/` 按画布、详情、仓储、播放器、实验室等业务区域组织。核心状态、派生展示和副作用分开。局部交互用 React hooks，复杂状态使用可辨识联合。确需跨页共享时按课程约定使用私有 Zustand store。
- 工作台以 1920 × 1080 为设计基准，文字至少 30 号，长内容分区、分页或滚动。PixiJS 负责图层与命中反馈，React 负责面板和操作流程。新增样式优先使用 Tailwind。清理订阅、画布、网络流和浏览器资源。
- 公共传输和运行时校验在 `frontend/src/api/`。业务调用器在 `src/apis/<service>/`，使用同名 XxxMessage 与只读输入、send 方法。Scala 路由在各服务 routes 注册，消息在 api 组织 IO，数据类型按服务独立放置。禁止让页面直接拼 API 路径或写死目录。
- Scala 3 采用不可变数据、纯函数和 Cats Effect IO / Resource。避免 var、可变累加器、命令式循环、手写 try/catch 和业务层 unsafeRun。跨服务调用公开消息，按原课程约定处理 Circe 编解码、模块边界和路由。
- 主画布使用 NDJSON 流。逐条读取并校验 revision、顺序、终帧和累计数。首帧应在计算结束前可见，拒绝、断流、取消及过期响应不得进入成功分支。编辑使旧回放失效。使用目录的 dense 时钟逐拍保存，长图也不跳拍。compact 模式按设备 ID 合并 delta，每个压缩块从完整状态开始。

## 交付检查

- `npm run build` 和 `npm test` 核对类型、资源、元数据与几何。更改路由和设备行为时执行 `.\run.ps1 -Verify -Port 8789`。服务运行时用 `npm run test:library` 对照 59 图。非默认端口先设置 AIC_URL。
- `tools/studio.test.mjs` 检查隔离、跨基地和 13 个演示副本。`tools/storage-backend.test.mjs` 通过真实 HTTP 直接验证 Scala，前端展示由 `tools/verify-web.mjs` 在 Chromium 独立验收。保持这两组断言独立。重点覆盖混存、跨格、满载、出入库、断电恢复、介质限制、端口模式与流式回放。
- 新能力或调用路径变化后同步 README 的入口、服务和页面对应表。汇报实际执行过的检查、现存限制以及未经实机证实的行为。
- `npm run test:bases` 验证真实界面上的合规、摆放和调试栈。`npm run test:shoudun` 将完整首墩四种工况及三张混合灌装夹具逐拍对照 IndustrialPlanner，再独立检查 90,000 件满仓情形的物料守恒。`npm run test:long` 通过真实 HTTP 核验十天回放。

- 气矿以 Schema 7 环境实体 aic_gas_vent 保留。复用 ResourcePlacement.prepare 校验，不能用选配方或初始产物替代矿点。编辑基地请求传 strictBase，独立图允许缺少外部结构。布局预览吸附不能默默改变导入坐标。
- 逐拍计量在 Worker 还原同帧 aliases 和跨帧 delta 后进行。首发故障、吞吐和能耗按全程记录，不能以可见回放块外推。选区对比沿用原图完整初态、外部结构、放置顺序和供电计划，复算并核对边界变化。
- resources、analysis、experiment、special 四套后端和交互检查已纳入 -Verify。完整图库按 npm run test:full 对照。npm run test:large 在独立页面量测大图。图纸、输入时长、内存口径与验证结论记入 docs/P0-P1验收.md。
