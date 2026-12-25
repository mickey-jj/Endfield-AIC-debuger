package services.presets.utils

import services.blueprint.objects.{FactoryLayout, RunScenario}
import services.presets.objects.{PresetCatalog, PresetEntry}
import services.registry.objects.Catalog
import services.simulation.objects.{ConditionChange, PhaseOrder, RunOptions}

private[presets] object BuiltInPresets:
  def build(catalog: Catalog): PresetCatalog =
    val layouts = PresetLayouts(catalog)
    def entry(id: String, subtitle: String, rate: String, tags: List[String], principle: String,
        mechanism: String, observe: String, uses: String, risks: String, layout: FactoryLayout,
        seconds: Int = 120, changes: List[ConditionChange] = Nil): PresetEntry =
      val footprint = s"${layout.width} × ${layout.height} 格"
      val options = RunOptions(seconds, PhaseOrder.DrainFirst, Some(0), None, changes)
      val scenario = RunScenario(options.portCursor, options.changes)
      PresetEntry(id, layout.name, subtitle, footprint, rate, tags, principle, mechanism, observe, uses, risks,
        layout.copy(runScenario = Some(scenario)), options)

    val modular = List(
      entry("mod-compact-furnace", "三格宽直连精炼", "蓝铁块 30 件/分", List("精炼", "满带"),
        "一炉每两秒吃一份蓝铁矿，刚好用满一条传送带。",
        "供料口、精炼炉和回收口的中间端口贴边相接，省掉转角和空白走廊。",
        "首件经过传输和加工后出库，进入稳态后每两秒送达一块蓝铁块。",
        "可按三格宽复制，用于需要单带蓝铁块的下游模块。",
        "输出口满仓或停止供电时，炉内产物会积压。",
        layouts.refinement("极简满速精炼单元")),
      entry("mod-grinder-chain", "双机同节拍直连", "蓝铁粉末 30 件/分", List("粉碎", "联产"),
        "精炼与粉碎都以两秒为一轮，中间蓝铁块供需一一对应。",
        "炉把蓝铁矿变成蓝铁块，粉碎机紧贴上一段出料口，成品粉末送入回收口。",
        "蓝铁块的生产和消耗曲线在启动后同步上升，成品粉末晚一个加工阶段。",
        "适合作为壤晶反应等蓝铁粉末配方的上游。",
        "从中间口分走蓝铁块会降低粉末产量。",
        layouts.refinement("精炼与粉碎紧凑联产", crush = true)),
      entry("mod-wuling-crystal", "成品与副产物各走一口", "壤晶 30 件/分，污水 30 件/分", List("武陵", "配平", "直排"),
        "每轮反应需要一份蓝铁粉末和两份壤晶废液，同时生成壤晶和污水。",
        "用 30 件/分的传送带和 60 件/分的管道喂料，壤晶和污水分别直送独立回收口。",
        "比较两种产物曲线。稳定后两者同速，反应池不应出现整批写入失败。",
        "适用于持续供料且有独立污水消纳的生产区。",
        "污水出口被封或回收容量耗尽时，成品也会因整批提交规则停产。",
        layouts.wuling("武陵壤晶无回压配平")),
      entry("mod-expanded-pool", "两条配方同时运行", "壤晶和液化息壤各 30 件/分", List("武陵", "扩容池", "双配方"),
        "扩容反应池可同时处理两条配方，各自跟踪投料和在制进度。",
        "两路固体和两路液体分别供给壤晶与液化息壤配方。两个管道输出口分别固定物品。",
        "两条配方可以同时提交。切断一侧原料再看另一条配方的进度。",
        "在一台扩容设备上组合两种中间产物并压缩占格。",
        "注意污水和液化息壤的去向。两条活动配方同时堵塞时可能触发自动清缓存。",
        layouts.expanded("扩容反应池双配方并行")),
      entry("mod-gas-manifold", "双气点汇流与下游节流", "双气矿各 20 件/分，末端上限 30 件/分", List("气矿", "管道汇流", "准入口"),
        "气矿采集泵放在 AIC 外，选中后可切换惰气、息壤气和每分钟产量。",
        "两处气矿向管道汇流器供气。管道准入口每两秒放行一件指定气体，其余气体留在上游。",
        "查看两处气源的累计产量和出口流量。移动气矿或调整供料速率可观察供给变化。",
        "用于把多处气矿汇到同一条管道，并按下游管线需求限速。",
        "长期供大于用会积压。扩大源点数量时也要考虑阀门和下游容量。",
        layouts.gasManifold("1.4 气矿多口汇流限速")),
      entry("mod-splitter-balance", "对称分流、补料和双出带", "两炉各 30 件/分，合计 60 件/分", List("分流", "汇流", "满载"),
        "共用主带分成两路各 15 件/分，再分别补足 15 件/分，可让两台炉同时满速。",
        "两只汇流器各处理一条分流支路和一条补料支路。两台炉各走一条独立成品带。",
        "看主带、分支和两只炉的累计过件量，启动后的两条出口斜率应相同。",
        "从共享原料线上分摊供给，再用本地支路为并排产线补料。",
        "从一条 30 件/分的带上无法取到 60 件/分。删除任一路补料会使对应炉欠料。",
        layouts.doubleFurnace("对称分流双炉满载配平"))
    )
    val dutyCycle = (10000 to 170000 by 16000).toList.flatMap(at => List(
      ConditionChange(at, "pulse-load", Some(true), None),
      ConditionChange(at + 3000, "pulse-load", Some(false), None)))
    val lab = List(
      entry("tech-overflow-valve", "让回堵自行触发备用通道", "主仓 3 件，备用支路接续", List("赤石科技", "回堵", "相位"),
        "当主仓塞满，主支路里的物料送不出去，下一件就会在备用支路的服务时刻被送走。",
        "主支路与上游同相，备用支路晚一秒。主带接得住时先送主仓，堵住后才等到备用窗口。",
        "主仓先填到 3 件，随后备用仓开始累计。把主仓容量调大可推迟溢流。",
        "让临时回收支路自动接住满仓溢料，检验回压保护。",
        "相位偏移是本场景的显式参数。备用仓也满时，回堵仍将向上游传播。",
        layouts.overflow("爆仓触发"), seconds = 45),
      entry("tech-blackout-pulse", "切断电源后从原进度继续", "5 秒断电，9 秒复电", List("赤石科技", "停机保进度", "供电"),
        "断电会冻结正在加工的批次。复电后延续剩余进度，已经扣除的原料无需再扣一次。",
        "使用两次供电条件切换对同一座精炼炉断电、复电，供料线保持运行。",
        "对照断电期累计产量的平段，观察复电后首件产出的时刻和累计耗料。",
        "验证间歇供电、维护窗口与首次出货时序。",
        "停电积累的物料可能在恢复后形成短时回压。修改切换时点会改变产出相位。",
        layouts.refinement("停电触发与断电重启"), seconds = 30,
        changes = List(ConditionChange(5000, "furnace", Some(false), None), ConditionChange(9000, "furnace", Some(true), None))),
      entry("tech-pwm-divider", "三级二分得到低频控制脉冲", "30 → 15 → 7.5 → 3.75 件/分", List("赤石科技", "二分", "PWM"),
        "每个分流器轮流把物料交给两条畅通支路，保留其中一路就把节拍减半。",
        "三层分流依次保留北向一路，另外一路交给旁路回收口。右侧精炼炉按八分频出口的时间表每轮通电三秒。",
        "对比三个旁路和八分频出口。出口每十六秒到一件，同时观察右侧精炼炉的停机与出货节拍。",
        "把低频物流节拍转成周期性短时供电，用于观察负载的启动和停机。",
        "旁路满仓会破坏二分比例。改动线路相位后，需要按新的到件时刻调整供电时间表。",
        layouts.divider("PWM 二进制分流控电"), seconds = 180, changes = dutyCycle),
      entry("tech-single-line-mux", "混带与混管并行分拣", "混带 30 件/分，混管 120 件/分", List("赤石科技", "混带", "混管", "分拣"),
        "蓝铁粉末与壤晶交替经过同一条传送带，清水与污水交替经过同一段管道。",
        "每条线路先汇流，末端分流器的两个出口分别连接只接受一种物料的准入口。",
        "查看混带与混管段的过件量，再检查两只存货口与两只储液罐各自收到的物料。",
        "在可用走廊不足时，共用长距离物流主干。",
        "某一物料无法及时分拣或消纳时，会占住共线段并拖慢另一种物料。",
        layouts.multiplex("单管多输与混带分拣")),
      entry("tech-pipe-pixel-art", "让 AIC 字样的笔画持续流动", "四路独立物料", List("赤石科技", "桥接", "画板"),
        "两个管道桥允许竖向腿和横向横杆在同格通过，各自保留原介质与去向。",
        "用管道绘制 A 的竖腿和横杆，用传送带绘制 I 和 C。分别给四条回路注入可辨认的物料。",
        "沿 A 的两个交点追踪水和污水，检查各自只出现在相应回收口。",
        "练习布局走线、交叉解耦和物流可视化。",
        "桥接端口存在方向约束。调换其中一条线路的输入方向会使画面堵塞。",
        layouts.pixelArt("管道画画 · AIC 物流电子画板")),
      entry("tech-fake-accounting", "闭环吞吐与对外产出对照", "净产出 0，内部两段持续过件", List("赤石科技", "蓝铁", "闭环"),
        "同一批蓝铁块与蓝铁粉末反复互转，每循环一轮都会增加账面生产与消耗。",
        "在精炼炉预种三份蓝铁粉末，粉末炼成蓝铁块，粉碎机再把蓝铁块还原为粉末并送回炉。",
        "对比累计生产、累计消耗和对外交付，前两者持续增加，对外交付始终为空。",
        "用来区分产线内部忙碌程度和可交付产出。",
        "闭环任何一段失电或堵住都会停转。循环物料还会占用设备容量。",
        layouts.accounting("蓝铁假账机")),
      entry("tech-anti-implosion", "并排比较有阀与无阀两条产线", "有保护壤晶支路 30 件/分", List("赤石科技", "武陵", "回压保护"),
        "污水支路满载时，将副产物分流到备用回收口可避免壤晶配方因整批无法写入而停机。",
        "两个反应池使用相同配方和产速。右边在容量相同的小污水仓前加入分流阀和备用回收口。",
        "左侧反应池出现出料受阻，右侧继续交付壤晶。比较两个成品仓的累计库存。",
        "评估副产物缓冲、旁路消纳和回压对主产线的影响。",
        "备用回收口同样有容量上限，需要定期消纳才能持续保护。",
        layouts.antiImplosion("武陵防连锁爆仓保护阀"))
    )
    PresetCatalog(modular, lab)
