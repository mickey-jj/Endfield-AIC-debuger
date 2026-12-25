package services.simulation.utils.priority

import services.simulation.objects.priority.{PriorityContest, PriorityPort}

/** 单竞争资源的单件仲裁。游标按优先级独立保存，缺省从组内第零项开始。 */
private[simulation] object PortPriority:

  private def normalize(value: Double): Int =
    if value >= 1 && value <= 9 && value == value.toInt then value.toInt
    else 5

  private def inputRule(
      contest: PriorityContest,
      splitterId: String
  ): PriorityPort => Int =
    val upstream = contest.ports.flatMap(_.neighbor)
    if !upstream.exists(_.definitionId == splitterId) then _ => 5
    else
      val last = upstream.reduceLeft { (a, b) =>
        if b.placementOrder > a.placementOrder then b else a
      }
      val splitterPriority = if last.definitionId == splitterId then 9 else 1
      port =>
        if port.neighbor.exists(_.definitionId == splitterId) then splitterPriority
        else 10 - splitterPriority

  private def outputRule(convergerId: String): PriorityPort => Int =
    port =>
      if port.neighbor.exists(_.definitionId == convergerId) then 9 else 5

  private def automatic(contest: PriorityContest): PriorityPort => Int =
    (contest.isInput, contest.definitionId) match
      case (true, "storager_1" | "log_converger") =>
        inputRule(contest, "log_splitter")
      case (true, "udpipe_loader_2" | "pipe_converger") =>
        inputRule(contest, "pipe_splitter")
      case (false, "storager_1") =>
        outputRule("log_converger")
      case (false, "udpipe_unloader_2") =>
        outputRule("pipe_converger")
      case _ => _ => 5

  def priorities(contest: PriorityContest): Map[String, Int] =
    val fallback: PriorityPort => Int =
      if contest.customEnabled then _ => 5 else automatic(contest)
    contest.ports.map { port =>
      val overrideValue =
        if contest.customEnabled then port.customPriority
        else port.explicitPriority
      port.id -> overrideValue.fold(fallback(port))(normalize)
    }.toMap

  private def cursor(cursors: Map[Int, Int], priority: Int, size: Int): Int =
    Math.floorMod(cursors.getOrElse(priority, 0), size)

  private def candidate(
      contest: PriorityContest,
      cursors: Map[Int, Int]
  ): Option[(Int, Vector[PriorityPort], String)] =
    val levels = priorities(contest)
    val groups = contest.ports.groupBy(port => levels(port.id))
    groups.toVector.sortBy(_._1).iterator.flatMap { case (priority, group) =>
      val start = cursor(cursors, priority, group.size)
      val ordered = group.drop(start) ++ group.take(start)
      ordered.find(port => port.neighbor.nonEmpty && port.available)
        .map(port => (priority, ordered, port.id))
    }.nextOption()

  /** 只选择候选，不推进游标。 */
  def select(
      contest: PriorityContest,
      cursors: Map[Int, Int] = Map.empty
  ): Option[String] =
    candidate(contest, cursors).map(_._3)

  /** 使用选择时的同一快照提交实际成交端口。None 表示未成交。 */
  def commit(
      contest: PriorityContest,
      cursors: Map[Int, Int],
      moved: Option[String]
  ): Map[Int, Int] =
    moved match
      case None => cursors
      case Some(id) =>
        candidate(contest, cursors) match
          case Some((priority, ordered, selected)) if selected == id =>
            val start = cursor(cursors, priority, ordered.size)
            val skipped = ordered.takeWhile { port =>
              port.neighbor.isEmpty || port.id == id
            }.size
            val next = (start + skipped) % ordered.size
            if next == start then cursors
            else cursors.updated(priority, next)
          case _ =>
            throw new IllegalArgumentException(s"成交端口与当前候选不符: $id")
