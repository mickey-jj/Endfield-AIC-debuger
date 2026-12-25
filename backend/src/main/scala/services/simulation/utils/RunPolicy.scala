package services.simulation.utils

import services.blueprint.objects.{FactoryLayout, Issue, Severity}
import services.simulation.objects.{MachineState, RunOptions}

private[services] object RunPolicy:
  val bottleneckStates = Set(MachineState.OutputBlocked, MachineState.PausedPower, MachineState.PausedActivation)
  val tickMs = 500
  private val daySeconds = 86400
  private val maxIntervals = 1440

  // 先校验工作区显式切换的设备并集，再按基地分发。未收到显式切换的基地沿用本地场景。
  def resolve(layout: FactoryLayout, supplied: RunOptions): RunOptions =
    val ids = layout.devices.iterator.map(_.id).toSet
    val local = supplied.changes.filter(change => ids(change.device))
    val scenario = layout.runScenario
    val changes = if local.nonEmpty then local else
      scenario.toList.flatMap(_.changes).filter(change =>
        ids(change.device) && change.atMs <= supplied.seconds.toLong * 1000)
    supplied.copy(portCursor = supplied.portCursor.orElse(scenario.flatMap(_.portCursor)), changes = changes)

  def issues(options: RunOptions, deviceIds: Set[String]): List[Issue] =
    def reject(message: String): Issue = Issue("CLOCK-01", Severity.Reject, message, None, None)
    val changes = options.changes
    val validDuration = options.seconds >= 1
    List(
      Option.when(!validDuration)(reject("仿真时长必须为正整数秒。")),
      Option.when(options.cellDelayMs.exists(ms => ms < tickMs || ms > 60000 || ms % tickMs != 0))(
        reject("每格延迟须为 500–60000 ms，且为 500 ms 的整数倍。")),
      Option.when(options.portCursor.exists(index => index < 0 || index > 2))(
        reject("起始口须为 0–2。")),
      Option.when(changes.exists(change => change.atMs < 0 || change.atMs % tickMs != 0 ||
        (validDuration && change.atMs > options.seconds.toLong * 1000)))(
        reject("切换时间须在本次仿真范围内，且为 500 ms 的整数倍。")),
      changes.find(change => !deviceIds(change.device)).map(change =>
        reject(s"切换指定的设备「${change.device}」不存在。").copy(element = Some(change.device))),
      Option.when(changes.distinctBy(change => (change.atMs, change.device)).size != changes.size)(
        reject("同一设备在同一时刻只接受一次切换。"))
    ).flatten

  // 步长整除一天，整日无需补点。仅末尾可能需要额外的非等距样本。
  def sampleIntervalSeconds(seconds: Int): Int =
    val minimum = ((seconds.toLong + maxIntervals - 1) / maxIntervals).toInt
    (minimum to daySeconds).find(daySeconds % _ == 0).getOrElse(daySeconds)

  def sampleIntervalMs(seconds: Int): Int =
    if seconds <= maxIntervals / 2 then tickMs else sampleIntervalSeconds(seconds) * 1000

  def sampleTimes(seconds: Int): List[Long] =
    (0L until seconds * 1000L by sampleIntervalMs(seconds).toLong).toList :+ (seconds * 1000L)

  // 连续四个完整节拍涵盖全部传送带相位。所有计时器到期且再无外部切换时，
  // 若四拍状态均未变，之后每轮的输入、相位和状态完全相同，只需补齐观测点。
  def advance[A](seconds: Int, lastChangeMs: Long, initial: A)(
      step: (A, Long) => A, record: (A, Long) => A, timersExpired: (A, Long) => Boolean
  ): A =
    @scala.annotation.tailrec
    def tick(before: A, now: Long, pending: List[Long], unchanged: Int): A =
      pending match
        case Nil => before
        case next :: rest =>
          val stepped = step(before, now)
          val still = if now > lastChangeMs && now > 0 && stepped == before then unchanged + 1 else 0
          val sampled = if now == next then record(stepped, now) else stepped
          val remaining = if now == next then rest else pending
          if still >= 4 && timersExpired(stepped, now - 3 * tickMs) then
            remaining.foldLeft(sampled)(record)
          else tick(sampled, now + tickMs, remaining, still)
    tick(initial, 0, sampleTimes(seconds), 0)
