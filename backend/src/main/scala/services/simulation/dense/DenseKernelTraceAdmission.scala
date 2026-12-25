package services.simulation.dense

/** 连续 Trace 持有的不可变准入口状态。
  *
  * 对应 MIT 上游固定提交
  * 46b0491749740b232f9bc352a1990c6135a6c1b1。
  *
  * 静态规则及边映射只在初始化时编译和校验一次。
  * 完整计数器由 Scala 跨拍持有，运输阶段只接收 normalize 后
  * 的 count 和 windowCount 快照。
  *
  * DenseTransportAdmissionInput 未携带设备索引和窗口时长。
  * 此处使用准入口索引作为内部设备标识，采用上游默认窗口时长。
  * 源端和目标端始终使用初始快照提供的精确边映射。
  */
private[dense] final case class DenseKernelTraceAdmission private (
    layout: DenseAdmissionLayout,
    rules: Vector[DenseTransportAdmissionRule],
    targets: Vector[Int],
    sources: Vector[Int],
    counters: Vector[DenseAdmissionCounter]
):

  /** 根据上一拍结算后的计数器推进窗口。 */
  def prepare(
      tick: Int,
      ticksPerSecond: Int
  ): Either[String, DenseKernelTraceAdmission.Prepared] =
    DenseAdmission
      .normalize(
        layout = layout,
        counters = counters,
        tick = tick,
        ticksPerSecond = ticksPerSecond
      )
      .map { normalized =>
        val snapshot = DenseTransportAdmissionInput(
          rules = rules,
          counters = normalized.counters.map { counter =>
            DenseTransportAdmissionCounter(
              count = counter.count,
              windowCount = counter.windowCount
            )
          },
          targets = targets,
          sources = sources
        )

        DenseKernelTraceAdmission.Prepared(
          previous = this,
          normalized = normalized,
          snapshot = snapshot,
          tick = tick
        )
      }

  /** 将已提交的运输事件按原始顺序转换为准入口事件。 */
  private def record(
      normalized: DenseAdmissionOutput,
      edges: Vector[Int],
      tick: Int
  ): Either[String, DenseKernelTraceAdmission] =
    edges.find(edge => edge < 0 || edge >= targets.size) match
      case Some(edge) =>
        Left(s"已提交移动的运输边索引 $edge 无效")

      case None =>
        val moves = edges.map { edge =>
          DenseAdmissionMove(
            source = sources(edge),
            target = targets(edge)
          )
        }

        DenseAdmission
          .recordMoves(
            layout = layout,
            state = normalized,
            moves = moves,
            tick = tick
          )
          .map { settled =>
            copy(counters = settled.counters)
          }

private[dense] object DenseKernelTraceAdmission:

  /** 单拍准入口上下文。
    *
    * snapshot 在整拍仲裁期间保持不变。
    * 本拍已提交事件对后续候选移动的影响由现有 allow 重建。
    * 拍末统一从 normalized 开始结算，避免重复累计。
    */
  final case class Prepared private[dense] (
      previous: DenseKernelTraceAdmission,
      normalized: DenseAdmissionOutput,
      snapshot: DenseTransportAdmissionInput,
      tick: Int
  ):

    val allow: (DenseTransportResult, Int, Int) => Boolean =
      DenseTransportAdmission.allow(snapshot)

    def recordEdges(
        edges: Vector[Int]
    ): Either[String, DenseKernelTraceAdmission] =
      previous.record(
        normalized = normalized,
        edges = edges,
        tick = tick
      )

  /** 运输桥接允许任意负数表示未启用限额。
    * DenseAdmission.compile 使用统一的 -1 哨兵值。
    */
  private def canonicalLimit(value: Int): Int =
    if value < 0 then DenseAdmission.Unlimited
    else value

  private def compileRules(
      rules: Vector[DenseTransportAdmissionRule]
  ): Either[String, DenseAdmissionLayout] =
    val admissionRules = rules.zipWithIndex.map {
      case (rule, index) =>
        DenseAdmissionRule(
          device = index,
          item = rule.itemIndex,
          limit = canonicalLimit(rule.limit),
          perWindowLimit = canonicalLimit(rule.perWindowLimit),
          windowSeconds = DenseAdmission.DefaultWindowSeconds,
          directDeposit = rule.directDeposit,
          storageIndexes = rule.storageIndexes
        )
    }

    DenseAdmission.compile(admissionRules)

  private def validateMapping(
      name: String,
      indexes: Vector[Int],
      edgeCount: Int,
      ruleCount: Int
  ): Either[String, Unit] =
    if indexes.size != edgeCount then
      Left(
        s"$name 数量 ${indexes.size} 与运输边数量 $edgeCount 不一致"
      )
    else
      indexes.zipWithIndex.collectFirst {
        case (index, edge)
            if index < DenseAdmission.NoneIndex ||
              index >= ruleCount =>
          s"$name 在运输边 $edge 上的准入口索引 $index 无效"
      } match
        case Some(message) => Left(message)
        case None          => Right(())

  private def validateStorage(
      rules: Vector[DenseTransportAdmissionRule],
      storageCount: Int
  ): Either[String, Unit] =
    rules.zipWithIndex.iterator
      .flatMap { case (rule, index) =>
        rule.storageIndexes.iterator.map { storageIndex =>
          (index, storageIndex)
        }
      }
      .collectFirst {
        case (index, storageIndex)
            if storageIndex < 0 || storageIndex >= storageCount =>
          s"准入口 $index 的储藏索引 $storageIndex 无效"
      } match
      case Some(message) => Left(message)
      case None          => Right(())

  private def validateCounters(
      input: DenseTransportAdmissionInput
  ): Either[String, Unit] =
    if input.counters.size != input.rules.size then
      Left("准入口规则与计数器数量不一致")
    else
      input.counters.zipWithIndex.collectFirst {
        case (counter, index) if counter.count < 0 =>
          s"准入口 $index 的累计计数不能为负数"

        case (counter, index) if counter.windowCount < 0 =>
          s"准入口 $index 的窗口计数不能为负数"
      } match
        case Some(message) => Left(message)
        case None          => Right(())

  /** 从唯一的初始快照构造连续执行状态。
    *
    * 初始运输计数器只包含累计计数和当前窗口计数。
    * 初始窗口位置根据已经完成的模拟拍数恢复。
    * 此后窗口历史和移动拍号完全由 DenseAdmission 维护。
    */
  def initialize(
      input: DenseTransportAdmissionInput,
      edgeCount: Int,
      storageCount: Int,
      completedTicks: Int,
      ticksPerSecond: Int
  ): Either[String, DenseKernelTraceAdmission] =
    if completedTicks < 0 then
      Left("初始模拟拍号不能为负数")
    else if ticksPerSecond <= 0 then
      Left("ticksPerSecond 必须为正数")
    else
      for
        layout <- compileRules(input.rules)
        _ <- validateCounters(input)
        _ <- validateMapping(
          name = "admissionTargets",
          indexes = input.targets,
          edgeCount = edgeCount,
          ruleCount = input.rules.size
        )
        _ <- validateMapping(
          name = "admissionSources",
          indexes = input.sources,
          edgeCount = edgeCount,
          ruleCount = input.rules.size
        )
        _ <- validateStorage(input.rules, storageCount)
      yield
        val windowStart = DenseAdmission.windowStartTick(
          tick = math.max(1, completedTicks),
          ticksPerSecond = ticksPerSecond,
          windowSeconds = DenseAdmission.DefaultWindowSeconds
        )

        val counters = input.counters.map { counter =>
          DenseAdmissionCounter(
            count = counter.count,
            windowCount = counter.windowCount,
            windowStart = windowStart,
            pastWindowCounts = Vector.empty,
            movedTicks = Vector.empty
          )
        }

        DenseKernelTraceAdmission(
          layout = layout,
          rules = input.rules,
          targets = input.targets,
          sources = input.sources,
          counters = counters
        )
