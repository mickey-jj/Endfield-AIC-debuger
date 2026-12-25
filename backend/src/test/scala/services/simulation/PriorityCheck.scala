package services.simulation

import services.simulation.objects.priority.*
import services.simulation.utils.priority.PortPriority

object PriorityCheck:

  private val ids = Vector("in_n", "in_e", "in_w")
  private val levels = Vector(1, 5, 9)

  private def port(
      id: String,
      definitionId: String = "line",
      order: Long = 0L
  ): PriorityPort =
    PriorityPort(id, Some(PriorityNeighbor(definitionId, order)), available = true)

  private def belt(values: Vector[Int]): PriorityContest =
    PriorityContest(
      "log_converger",
      isInput = true,
      ports = ids.zip(values).map { case (id, value) =>
        port(id).copy(customPriority = Some(value.toDouble))
      },
      customEnabled = true
    )

  private def take(
      contest: PriorityContest,
      cursors: Map[Int, Int] = Map.empty
  ): (String, Map[Int, Int]) =
    val selected = PortPriority.select(contest, cursors)
    val id = selected.getOrElse(sys.error("预期存在可成交端口"))
    (id, PortPriority.commit(contest, cursors, selected))

  private def sequence(contest: PriorityContest, count: Int): Vector[String] =
    (0 until count).foldLeft((Vector.empty[String], Map.empty[Int, Int])) {
      case ((result, cursors), _) =>
        val (id, next) = take(contest, cursors)
        (result :+ id, next)
    }._1

  def sequences(): Vector[(String, Vector[String])] =
    for
      n <- levels
      e <- levels
      w <- levels
    yield
      val values = Vector(n, e, w)
      val best = ids.zip(values).collect {
        case (id, value) if value == values.min => id
      }
      val actual = sequence(belt(values), 18)
      val expected = Vector.tabulate(18)(i => best(i % best.size))
      assert(actual == expected, s"${values.mkString} $actual")
      (values.mkString, actual)

  private def checkFiniteSources(): Unit =
    val contest = belt(Vector(1, 1, 9))
    val stock = Map("in_n" -> 2, "in_e" -> 1, "in_w" -> 3)
    val initial = (stock, Map.empty[Int, Int], Vector.empty[String])
    val (remaining, cursors, actual) = (0 until 6).foldLeft(initial) {
      case ((counts, current, result), _) =>
        val snapshot = contest.copy(ports = contest.ports.map { p =>
          p.copy(available = counts(p.id) > 0)
        })
        val (id, next) = take(snapshot, current)
        (counts.updated(id, counts(id) - 1), next, result :+ id)
    }
    assert(actual == Vector("in_n", "in_e", "in_n", "in_w", "in_w", "in_w"))
    assert(remaining.values.forall(_ == 0))
    assert(cursors.getOrElse(1, 0) == 1)

  private def checkCursors(): Unit =
    val base = belt(Vector(5, 5, 5))
    val dead = base.copy(ports = base.ports.updated(
      0, base.ports.head.copy(neighbor = None)
    ))
    val (first, afterFirst) = take(dead)
    assert(first == "in_e" && afterFirst == Map(5 -> 2))
    val (second, afterSecond) = take(dead, afterFirst)
    assert(second == "in_w" && afterSecond == Map(5 -> 1))
    assert(sequence(dead, 4) == Vector("in_e", "in_w", "in_e", "in_w"))

    val blocked = base.copy(ports = base.ports.updated(
      0, base.ports.head.copy(available = false)
    ))
    val (fallback, unchanged) = take(blocked)
    assert(fallback == "in_e" && unchanged.isEmpty)
    assert(take(base, unchanged)._1 == "in_n")

    val mixed = belt(Vector(1, 1, 9))
    val (_, highCursor) = take(mixed)
    assert(highCursor == Map(1 -> 1))
    val lowOnly = mixed.copy(ports = mixed.ports.map { p =>
      p.copy(available = p.id == "in_w")
    })
    val (low, afterLow) = take(lowOnly, highCursor)
    assert(low == "in_w" && afterLow == highCursor)
    assert(take(mixed, afterLow)._1 == "in_e")

    val exhausted = mixed.copy(ports = mixed.ports.map(_.copy(available = false)))
    assert(PortPriority.select(exhausted, highCursor).isEmpty)
    assert(PortPriority.commit(exhausted, highCursor, None) == highCursor)
    assert(PortPriority.select(mixed, highCursor).contains("in_e"))
    assert(PortPriority.commit(mixed, highCursor, None) == highCursor)
    assert(PortPriority.select(base.copy(ports = Vector.empty)).isEmpty)

  private def checkRules(): Unit =
    val split = port("s", "log_splitter", 1L)
    val line = port("l", "line", 2L)
    val input = PriorityContest("storager_1", true, Vector(split, line))
    assert(PortPriority.priorities(input) == Map("s" -> 1, "l" -> 9))
    val reversed = input.copy(ports = Vector(port("s", "log_splitter", 3L), line))
    assert(PortPriority.priorities(reversed) == Map("s" -> 9, "l" -> 1))
    val tied = input.copy(ports = Vector(port("s", "log_splitter", 2L), line))
    assert(PortPriority.select(tied).contains("l"))
    assert(PortPriority.select(input.copy(definitionId = "log_converger")).contains("s"))
    assert(PortPriority.priorities(input.copy(definitionId = "pipe_converger"))
      == Map("s" -> 5, "l" -> 5))

    val explicit = input.copy(ports = Vector(
      split.copy(explicitPriority = Some(7.0), customPriority = Some(9.0)),
      line.copy(explicitPriority = Some(2.0))
    ))
    assert(PortPriority.priorities(explicit) == Map("s" -> 7, "l" -> 2))
    assert(PortPriority.priorities(explicit.copy(customEnabled = true))
      == Map("s" -> 9, "l" -> 5))

    Vector(0.0, -1.0, 10.0, 1.5, Double.NaN, Double.PositiveInfinity).foreach { value =>
      val invalid = input.copy(ports = Vector(
        split.copy(explicitPriority = Some(value), customPriority = Some(value)),
        line
      ))
      assert(PortPriority.priorities(invalid) == Map("s" -> 5, "l" -> 9))
      assert(PortPriority.priorities(invalid.copy(customEnabled = true))
        == Map("s" -> 5, "l" -> 5))
    }

    val output = PriorityContest(
      "storager_1", false, Vector(port("c", "log_converger"), line)
    )
    assert(PortPriority.priorities(output) == Map("c" -> 9, "l" -> 5))
    assert(PortPriority.select(output).contains("l"))
    val pipeOutput = PriorityContest(
      "udpipe_unloader_2", false, Vector(port("c", "pipe_converger"), line)
    )
    assert(PortPriority.priorities(pipeOutput) == Map("c" -> 9, "l" -> 5))
    assert(PortPriority.select(pipeOutput.copy(ports = Vector(
      port("c", "pipe_converger"), line.copy(available = false)
    ))).contains("c"))

    val unsorted = PriorityContest(
      "log_converger", true, Vector(port("z"), port("a"), port("m"))
    )
    assert(sequence(unsorted, 4) == Vector("z", "a", "m", "z"))

  private def pipeCases(): Vector[(String, String)] =
    val lineLast = PriorityContest(
      "pipe_converger",
      true,
      Vector(port("a-split", "pipe_splitter", 1L), port("b-1", "pipe_line", 2L))
    )
    val splitterLast = lineLast.copy(ports = Vector(
      port("a-split", "pipe_splitter", 2L), port("b-1", "pipe_line", 1L)
    ))
    val custom = splitterLast.copy(
      customEnabled = true,
      ports = splitterLast.ports.map { p =>
        p.copy(customPriority = Some(if p.id == "a-split" then 1.0 else 9.0))
      }
    )
    assert(PortPriority.priorities(lineLast.copy(definitionId = "udpipe_loader_2"))
      == Map("a-split" -> 1, "b-1" -> 9))
    val actual = Vector(
      "line-last" -> take(lineLast)._1,
      "splitter-last" -> take(splitterLast)._1,
      "custom" -> take(custom)._1
    )
    assert(actual.map(_._2) == Vector("a-split", "b-1", "a-split"))
    actual

  def main(args: Array[String]): Unit =
    checkFiniteSources()
    checkCursors()
    checkRules()
    val combinations = sequences()
    val pipes = pipeCases()
    assert(combinations.size == 27)
    combinations.foreach { case (key, result) =>
      println(s"$key ${result.mkString(",")}")
    }
    pipes.foreach { case (name, id) =>
      println(s"pipe $name $id")
    }