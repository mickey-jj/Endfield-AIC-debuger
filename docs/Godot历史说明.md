# 终末地基建调试器（AIC Debugger v0.2）

基于 **Godot 4.7.2 + Scala 3 + Cats Effect** 构建的《明日方舟：终末地》AIC 集成工业系统离线仿真与调试工作台，内置 `1.7.2@12286495-6` 真实设施、端口、物品与配方规则。

```powershell
.\run.ps1
.\run.ps1 -Verify
.\run.ps1 -VerifyRegions
```

启动器会自动查找本机 Godot 4.7.2 与 Java 22，也可通过 `-Godot`、`-Java` 显式指定路径。

[界面与动效预览](docs/界面与动效.md) · [开屏](docs/ui-dec19/home.png) · [搭建](docs/ui-dec19/building.png) · [回放](docs/ui-dec19/play.png)

## 公开蓝图与仿真重构

运行 `run.ps1` 后点顶部「公开蓝图」。选中产线，设定秒数并运行，点击设备查看指定时刻的槽位与加工状态。可编辑端口优先组，另存副本。公开蓝图使用随包 Scala 内核，运行只需 Godot 和 Java 22。Node.js 仅用于参考对照和目录构建。

内置 [19 张公开产线](godot/industrial/blueprints)和 [40 张物流测试图](godot/industrial/fixtures)，每张图是一份 Schema 7 JSON。运行后在「产线概览」翻页查看 Scala 编译的物理连接、运行节点和传输边。Scala 在本地直接推进每拍，并输出终帧、运输摘要和拓扑诊断。

[重构说明](docs/工业仿真重构.md) · [独立拓扑对照](docs/scala-nodes-results.json) · [预编译初态连续对照](docs/scala-continuous-results.json) · [打包接入对照](docs/industrial-results.json) · [跨基地对照](docs/industrial-region.json)

## 首墩实机复刻

在「更多 → 首墩 · 混合灌装」运行一天。详见[产线解读、实测结果与模型限制](docs/首墩实机复刻.md)。

## 按天验证

1. 点左上角「武陵 ⇄」或「谷地 ⇄」切换地区。四号谷地首次加载外环取矿、精炼、入箱的示例。地区间分别保留本次会话的布局和结果。需要长期保存时请导出布局。
2. 从「更多 → 系统设置 → 草稿摆放与仿真」选择 1、3 或 7 天，再点「运行仿真」。默认 30 秒供快速调试。播放倍率只影响回看。
3. 打开「分析 → 产耗统计」，下拉选择全程累计、平均每分钟或某一天。「共享仓库」比较期初和期末，「瓶颈定位」按基地回到事件时刻。F10 查看当前基地曲线，设备详情展示仿真终态。
4. 按 X 框选，点「自动分析」检查边界估算和告警。「隔离调试」使用虚拟端点，点「退出隔离」恢复基地结果。完整设计见[日级仿真与选区调试](docs/日级仿真与选区调试.md)。

## 界面与核心功能

- **原版风格实体画布**：俯视 2D 设备占模、高对比中文标识、白边圆形产物徽章、圆角传送带/管道及流动产物动画；全界面严格执行 **≥ 30 号字 + 分页拆分** 规范。
- **底部原版制造栏（可切左侧栏）**：默认采用游戏同款底部快捷制造栏（`1`–`6` 快捷槽、`Z` 展开横向四列制造目录），可在「设置 → 1. 界面与制造栏」一键切为左侧建造栏，或切换实体占模/蓝图线框外观。
- **0× 时停 ～ 3600× 加速与单步调试**：仿真播放条支持 `0× / 1× / 5× / 25× / 100× / 3600×` 倍速切换、`+0.5s` 逐拍步进及一键跳转首个堵塞根因。
- **框选自动分析 & 框选隔离调试**：按 `X` 进入框选模式（默认左键拖动为移动设备/平移画布，不误触框选），框选后顶部浮现操作胶囊，支持统计净产耗/功耗/紧凑度，以及自动挂载虚拟边界口独立仿真。
- **自定义原料产速 & 气矿/矿脉/水源点位**：底部「气矿」工具可在画布自由放置/移除 `GasVent / OreVein / WaterSource` 资源点；源头设备右侧检视器可一键切换 `20 / 30 / 60 / 120 /min` 自定义供料速率。
- **草稿摆放 & 运行前合规闸门**：在「设置 → 2. 草稿摆放与仿真」开启后，重叠或越界仍可先放置暂存；点击「运行」前弹出分页合规闸门，支持逐项定位修复。
- **独立蓝图编辑器**：从「蓝图 → 独立蓝图编辑器」或框选胶囊进入完全隔离的蓝图画布，支持独立设计、JSON 导入/导出、保存至蓝图库及一键部署到主图。
- **模块库 & 社区「赤石科技」实验室**：顶部「实验室」内置 **6 套配平最小体积模块化产线** 与 **7 套社区「赤石科技」装置**（爆仓触发、停电触发与断电重启、PWM 二进制分流控电、单管多输与混带分拣、管道画画电子画板、蓝铁假账机、武陵防连锁爆仓保护阀），每套均分 3 页介绍原理、观察要点与实战用途，支持 `10× 演示` 与 `100× 验证`。
- **非玩家友好引导**：顶部「引导」提供 5 页简洁速览与 4 步一键评审体验剧本。

## 快捷操作

| 操作 | 键鼠 |
| --- | --- |
| 选取与移动 | 左键选择，左键直接拖移设备或拖空白平移画布；`M` 移动、`Esc` 取消 |
| 放置与旋转 | `Z` 展开制造目录、`1`–`6` 快捷栏、`R` 旋转、`Tab` 切换模式/开关 |
| 铺线 | `E` 传送带、`Q` 管道，从输出口拖线或点选首尾，`R` 切换转弯方向 |
| 框选调试 | `X` 框选、`Shift` 追加、`Ctrl+C` 复制、`F` 收纳，顶部胶囊一键自动分析/隔离调试 |
| 蓝图与视窗 | `F1` 蓝图库、`Ctrl+S` 保存选区、`F2` 物流分层、`F10` 工业简报、`Ctrl+R` 旋转镜头 |

## 架构与服务链路

| 页面 / 触发点 | 前端请求 (`godot/apis/`) | 后端消息 (`backend/src/main/scala/services/`) | 领域计算 / 数据 |
| --- | --- | --- | --- |
| 公开蓝图 | `SimulateIndustrialRequest` | `simulation.api.SimulateIndustrialMessage` | `simulation.dense` 负责独立的拓扑编译、逐拍推进和报告生成，避免与旧格式物流规则混用 |
| 工作台启动 | `GetCatalogRequest` | `registry.api.GetCatalogMessage` | 加载 `1.7.2@12286495-6` 规则库 |
| 实验室页面 | `GetPresetsRequest` | `presets.api.GetPresetsMessage` | `presets.utils.BuiltInPresets`（6 模块 + 7 赤石科技） |
| 检查布局 / 合规闸门 | `DiagnoseBlueprintRequest` | `blueprint.api.DiagnoseBlueprintMessage` | `blueprint.utils.BlueprintChecks`（支持草稿全量违规汇总） |
| 独立布局「运行」 | `SimulateBlueprintRequest` | `simulation.api.SimulateBlueprintMessage` | `simulation.utils.Simulation`（支持自定义产速与资源点） |
| 框选「自动分析」 | `AnalyseSelectionRequest` | `selection.api.AnalyseSelectionMessage` | `selection.utils.SelectionGraph`（子图净产耗/紧凑度/功耗） |
| 框选「隔离调试」 | `SimulateSelectionRequest` | `selection.api.SimulateSelectionMessage` | `selection.utils.SelectionGraph → simulation.api.SimulateBlueprintMessage`（虚拟边界隔离仿真） |
| 地区工作区启动 | GetWorkspaceDefaultsRequest | workspace.api.GetWorkspaceDefaultsMessage | WorkspaceDefaults 提供武陵三基地及两区模板 |
| 多基地诊断 | DiagnoseWorkspaceRequest | workspace.api.DiagnoseWorkspaceMessage | WorkspaceRegions、BlueprintChecks、BusTopology |
| 运行仿真 / 全局总览 | SimulateWorkspaceRequest | workspace.api.SimulateWorkspaceMessage | WorkspaceSimulation 统一推进各基地，采样共享仓 |

Godot 的公共本地进程与 HTTP 传输在 godot/api/transport.gd。所有仿真均在进程内计算，不写入数据库，也不会自动把期末库存变为下次运行的期初库存。Scala 工程的 build.sbt 已将 godot/data 纳入资源目录。更新 runtime/aic-debugger.jar 时须包含 catalog.json 和 dense-static-catalog.json。

## 验证入口

- `./run.ps1 -VerifyIndustrial` 验证公开蓝图界面使用 Scala 内核。[切换验收](docs/scala-api-results.json)记录 59 图摘要对照。`npm run verify:scala-api`、`npm run verify:scala-policies`、`npm run verify:scala-harvest` 分别复跑归档对照、规则回归和精育收获周期。

- ./run.ps1 -Verify 运行基础操作与实时仿真、简报、导入导出验证。
- ./run.ps1 -VerifyRegions 运行 Godot 地区切换、谷地精炼、武陵三日、四页总览、跨基地定位和选区隔离验证。
- tools/verify_rules.py、tools/verify_workspace.py、tools/verify_days.py 从本地消息入口验证规则、预设与日级边界。运行条件和结果见[验证记录](docs/日级仿真与选区调试.md)。
