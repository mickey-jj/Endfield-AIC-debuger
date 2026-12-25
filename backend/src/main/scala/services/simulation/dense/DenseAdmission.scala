package services.simulation.dense

import scala.annotation.tailrec

/** Dense 准入口纯函数结算。
  *
  * 上游 MIT 固定提交
  * 46b0491749740b232f9bc352a1990c6135a6c1b1
  *
  * 每个 tick 先 normalize，再由主仲裁调用 canAdmit / canRelease。
  * 只有实际提交的移动才调用 recordMove。
  */
object DenseAdmission:
  val NoneIndex: Int = -1
  val Unlimited: Int = -1
  val DefaultWindowSeconds: Int = 10
  val SecondsPerMinute: Int = 60

  /** 根据 storageIndex 读取当前物品索引与库存数量。 */
  type StorageReader = Int => (Int, Int)

  def compile(
      rules: Vector[DenseAdmissionRule]
  ): Either[String, DenseAdmissionLayout] =
    rules.zipWithIndex.collectFirst {
      case (rule, index) if rule.device < 0 =>
        s"准入口 $index 的设备索引无效"

      case (rule, index) if rule.item < NoneIndex =>
        s"准入口 $index 的物品索引无效"

      case (rule, index) if rule.limit < Unlimited =>
        s"准入口 $index 的累计限额无效"

      case (rule, index) if rule.perWindowLimit < Unlimited =>
        s"准入口 $index 的窗口限额无效"

      case (rule, index) if rule.windowSeconds <= 0 =>
        s"准入口 $index 的窗口时长必须为正数"

      case (rule, index) if rule.storageIndexes.exists(_ < 0) =>
        s"准入口 $index 的存储索引无效"
    } match
      case Some(error) => Left(error)
      case None        => Right(new DenseAdmissionLayout(rules))

  /** 对应上游 floor(perMinuteLimit / (60 / windowSeconds))。 */
  def resolvePerWindowLimit(
      perMinuteLimit: Int,
      windowSeconds: Int = DefaultWindowSeconds
  ): Int =
    if perMinuteLimit < 0 then Unlimited
    else
      val value =
        perMinuteLimit.toLong * math.max(0, windowSeconds).toLong /
          SecondsPerMinute.toLong

      math.min(value, Int.MaxValue.toLong).toInt

  /** 窗口以 tick 1 为起点。 */
  def windowStartTick(
      tick: Int,
      ticksPerSecond: Int,
      windowSeconds: Int
  ): Int =
    val windowTicks =
      math.max(1L, ticksPerSecond.toLong * windowSeconds.toLong)

    val elapsed = math.max(0L, tick.toLong - 1L)

    (1L + elapsed / windowTicks * windowTicks).toInt

  def isWindowBoundary(
      tick: Int,
      ticksPerSecond: Int,
      windowSeconds: Int
  ): Boolean =
    val windowTicks =
      ticksPerSecond.toLong * windowSeconds.toLong

    tick >= 1 &&
      ticksPerSecond > 0 &&
      windowSeconds > 0 &&
      (tick.toLong - 1L) % windowTicks == 0L

  /** 仅在精确窗口边界切换，不补算跳过的窗口。 */
  def normalize(
      rule: DenseAdmissionRule,
      counter: DenseAdmissionCounter,
      tick: Int,
      ticksPerSecond: Int
  ): DenseAdmissionCounter =
    if counter.windowStart == tick ||
        !isWindowBoundary(tick, ticksPerSecond, rule.windowSeconds)
    then counter
    else
      rotateWindow(
        counter,
        tick,
        ticksPerSecond,
        rule.windowSeconds
      )

  private def rotateWindow(
      counter: DenseAdmissionCounter,
      tick: Int,
      ticksPerSecond: Int,
      windowSeconds: Int
  ): DenseAdmissionCounter =
    val cutoff =
      tick.toLong - ticksPerSecond.toLong * SecondsPerMinute.toLong

    val windowsPerMinute =
      SecondsPerMinute / windowSeconds

    val appended =
      counter.pastWindowCounts :+ counter.windowCount

    // 对应上游 push 后至多 shift 一次。
    val past =
      if appended.size > windowsPerMinute then appended.drop(1)
      else appended

    counter.copy(
      windowCount = 0,
      windowStart = tick,
      pastWindowCounts = past,
      movedTicks = counter.movedTicks.filter(_.toLong > cutoff)
    )

  /** 按窗口时长分组，非边界 tick 不遍历分组内的准入口。 */
  def normalize(
      layout: DenseAdmissionLayout,
      counters: Vector[DenseAdmissionCounter],
      tick: Int,
      ticksPerSecond: Int
  ): Either[String, DenseAdmissionOutput] =
    if counters.size != layout.rules.size then
      Left("准入口规则与计数器数量不一致")
    else if tick < 1 then
      Left("tick 必须从 1 开始")
    else if ticksPerSecond <= 0 then
      Left("ticksPerSecond 必须为正数")
    else
      val initial = DenseAdmissionOutput(counters)

      val result =
        layout.windowGroups.foldLeft(initial) {
          case (state, (seconds, indexes)) =>
            if !isWindowBoundary(tick, ticksPerSecond, seconds) then
              state
            else
              indexes.foldLeft(state) { (current, index) =>
                val counter = current.counters(index)

                if counter.windowStart == tick then current
                else
                  val next =
                    rotateWindow(
                      counter,
                      tick,
                      ticksPerSecond,
                      seconds
                    )

                  current.copy(
                    counters = current.counters.updated(index, next),
                    dirtyDevices =
                      current.dirtyDevices + layout.rules(index).device
                  )
              }
        }

      Right(result)

  /** 未设窗口限额时返回 -1，已耗尽时返回 0。 */
  def windowRemaining(
      rule: DenseAdmissionRule,
      counter: DenseAdmissionCounter
  ): Int =
    if rule.perWindowLimit < 0 then Unlimited
    else
      math.max(
        0L,
        rule.perWindowLimit.toLong - counter.windowCount.toLong
      ).min(Int.MaxValue.toLong).toInt

  /** 扣除普通准入口尚未释放的缓冲物品。 */
  def windowRemaining(
      rule: DenseAdmissionRule,
      counter: DenseAdmissionCounter,
      bufferedCount: Long
  ): Int =
    val remaining = windowRemaining(rule, counter)

    if remaining < 0 || rule.directDeposit then remaining
    else
      math.max(
        0L,
        remaining.toLong - math.max(0L, bufferedCount)
      ).toInt

  def totalRemaining(
      rule: DenseAdmissionRule,
      counter: DenseAdmissionCounter
  ): Int =
    if rule.limit < 0 then Unlimited
    else
      math.max(
        0L,
        rule.limit.toLong - counter.count.toLong
      ).min(Int.MaxValue.toLong).toInt

  /** 同一物理存储可能被多个槽引用，只累计一次。 */
  def countBuffered(
      rule: DenseAdmissionRule,
      item: Int,
      readStorage: StorageReader
  ): Long =
    if rule.directDeposit then 0L
    else
      rule.uniqueStorageIndexes.foldLeft(0L) { (total, index) =>
        val (storedItem, storedCount) = readStorage(index)

        if storedItem == item then
          total + math.max(0, storedCount).toLong
        else total
      }

  /** 为不可变库存向量构造读取回调，缺失槽视为空槽。 */
  def storageReader(
      slotItemIndexes: Vector[Int],
      slotCounts: Vector[Int]
  ): StorageReader =
    index =>
      (
        slotItemIndexes.lift(index).getOrElse(NoneIndex),
        slotCounts.lift(index).getOrElse(0)
      )

  /** 未配置物品时直接放行。
    *
    * bufferedCount 使用按名参数，直接入库和物品不匹配时不读取库存。
    */
  def canAdmit(
      rule: DenseAdmissionRule,
      counter: DenseAdmissionCounter,
      item: Int,
      bufferedCount: => Long
  ): Boolean =
    if rule.item == NoneIndex then true
    else if rule.item != item then false
    else
      val buffered =
        if rule.directDeposit then 0L
        else math.max(0L, bufferedCount)

      val totalAllowed =
        rule.limit < 0 ||
          counter.count.toLong + buffered < rule.limit.toLong

      val rateAllowed =
        rule.perWindowLimit < 0 ||
          buffered < windowRemaining(rule, counter).toLong

      totalAllowed && rateAllowed

  /** 主仲裁目标端检查。不存在准入口时放行。 */
  def canAdmit(
      layout: DenseAdmissionLayout,
      counters: Vector[DenseAdmissionCounter],
      target: Int,
      item: Int,
      readStorage: StorageReader
  ): Boolean =
    if target == NoneIndex then true
    else
      (layout.rules.lift(target), counters.lift(target)) match
        case (Some(rule), Some(counter)) =>
          canAdmit(
            rule,
            counter,
            item,
            countBuffered(rule, item, readStorage)
          )

        case _ => false

  /** 释放检查只使用已结算计数，不重复扣除缓冲库存。 */
  def canRelease(
      rule: DenseAdmissionRule,
      counter: DenseAdmissionCounter,
      item: Int
  ): Boolean =
    if rule.item == NoneIndex then true
    else if rule.item != item then false
    else
      (rule.limit < 0 || counter.count < rule.limit) &&
        (
          rule.perWindowLimit < 0 ||
            counter.windowCount < rule.perWindowLimit
        )

  /** 主仲裁源端检查。 */
  def canRelease(
      layout: DenseAdmissionLayout,
      counters: Vector[DenseAdmissionCounter],
      source: Int,
      item: Int
  ): Boolean =
    if source == NoneIndex then true
    else
      (layout.rules.lift(source), counters.lift(source)) match
        case (Some(rule), Some(counter)) =>
          canRelease(rule, counter, item)

        case _ => false

  private def increment(
      layout: DenseAdmissionLayout,
      state: DenseAdmissionOutput,
      index: Int,
      tick: Int
  ): Either[String, DenseAdmissionOutput] =
    (layout.rules.lift(index), state.counters.lift(index)) match
      case (Some(rule), Some(counter)) =>
        if counter.count == Int.MaxValue ||
            counter.windowCount == Int.MaxValue
        then Left(s"准入口 $index 的计数超出 Int 范围")
        else
          val next = counter.copy(
            count = counter.count + 1,
            windowCount = counter.windowCount + 1,
            movedTicks = counter.movedTicks :+ tick
          )

          Right(
            state.copy(
              counters = state.counters.updated(index, next),
              dirtyDevices = state.dirtyDevices + rule.device,
              incrementedPorts = state.incrementedPorts :+ index
            )
          )

      case _ =>
        Left(s"准入口索引 $index 无效")

  /** 一次已提交移动严格按 target、source 的顺序结算。
    *
    * target 仅在直接入库且配置物品时递增。
    * source 只要存在就递增，包括未配置物品的准入口。
    * 两端索引相同时，source 基于 target 更新后的状态继续递增。
    */
  def recordMove(
      layout: DenseAdmissionLayout,
      state: DenseAdmissionOutput,
      move: DenseAdmissionMove,
      tick: Int
  ): Either[String, DenseAdmissionOutput] =
    if tick < 1 then Left("tick 必须从 1 开始")
    else if state.counters.size != layout.rules.size then
      Left("准入口规则与计数器数量不一致")
    else
      val afterTarget =
        if move.target == NoneIndex then Right(state)
        else
          layout.rules.lift(move.target) match
            case Some(rule)
                if rule.directDeposit && rule.item != NoneIndex =>
              increment(layout, state, move.target, tick)

            case Some(_) =>
              Right(state)

            case None =>
              Left(s"目标准入口索引 ${move.target} 无效")

      afterTarget.flatMap { current =>
        if move.source == NoneIndex then Right(current)
        else increment(layout, current, move.source, tick)
      }

  /** 顺序消费已提交事件，保留跨事件的计数依赖。 */
  def recordMoves(
      layout: DenseAdmissionLayout,
      state: DenseAdmissionOutput,
      moves: Vector[DenseAdmissionMove],
      tick: Int
  ): Either[String, DenseAdmissionOutput] =
    @tailrec
    def loop(
        offset: Int,
        current: DenseAdmissionOutput
    ): Either[String, DenseAdmissionOutput] =
      if offset >= moves.size then Right(current)
      else
        recordMove(layout, current, moves(offset), tick) match
          case Left(error) => Left(error)
          case Right(next) => loop(offset + 1, next)

    loop(0, state)

  /** 使用预编译布局结算，适合主仿真循环复用。 */
  def settle(
      layout: DenseAdmissionLayout,
      counters: Vector[DenseAdmissionCounter],
      tick: Int,
      ticksPerSecond: Int,
      moves: Vector[DenseAdmissionMove]
  ): Either[String, DenseAdmissionOutput] =
    normalize(layout, counters, tick, ticksPerSecond).flatMap { state =>
      recordMoves(layout, state, moves, tick)
    }

  /** 自包含的交换入口。moves 已通过仲裁，不再次执行准入检查。 */
  def settle(
      input: DenseAdmissionInput
  ): Either[String, DenseAdmissionOutput] =
    compile(input.rules).flatMap { layout =>
      settle(
        layout,
        input.counters,
        input.tick,
        input.ticksPerSecond,
        input.moves
      )
    }

  def snapshot(
      rule: DenseAdmissionRule,
      counter: DenseAdmissionCounter,
      port: DenseAdmissionPort
  ): DenseAdmissionSnapshot =
    DenseAdmissionSnapshot(
      portId = port.portId,
      portGroupId = port.portGroupId,
      portDefinitionId = port.portDefinitionId,
      itemId = port.itemId,
      limit = Option.when(rule.limit >= 0)(rule.limit),
      count = counter.count,
      perMinuteLimit = port.perMinuteLimit,
      rateWindowCount = counter.windowCount,
      pastWindowCounts = counter.pastWindowCounts,
      moveTicks = counter.movedTicks
    )

  /** 仅遍历指定设备的准入口，同名快照键按端口顺序覆盖。 */
  def snapshots(
      layout: DenseAdmissionLayout,
      counters: Vector[DenseAdmissionCounter],
      ports: Vector[DenseAdmissionPort],
      device: Int
  ): Map[String, DenseAdmissionSnapshot] =
    layout.devicePorts(device).foldLeft(
      Map.empty[String, DenseAdmissionSnapshot]
    ) { (result, index) =>
      (ports.lift(index), counters.lift(index)) match
        case (Some(port), Some(counter)) =>
          result.updated(
            port.snapshotKey,
            snapshot(layout.rules(index), counter, port)
          )

        case _ => result
    }
