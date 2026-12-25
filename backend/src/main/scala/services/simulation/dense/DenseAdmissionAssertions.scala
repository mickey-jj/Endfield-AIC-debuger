package services.simulation.dense

import io.circe.syntax.*

/** 无额外测试框架依赖，可直接调用 DenseAdmissionAssertions.run()。 */
object DenseAdmissionAssertions:
  def run(): Unit =
    val bufferedRule = DenseAdmissionRule(
      device = 3,
      item = 7,
      limit = 10,
      perWindowLimit = 4,
      windowSeconds = 10,
      directDeposit = false,
      storageIndexes = Vector(0, 0, 1, 2, 3)
    )

    val directRule = bufferedRule.copy(
      device = 4,
      directDeposit = true,
      windowSeconds = 60
    )

    val unconfigured = bufferedRule.copy(
      item = -1,
      limit = 0,
      perWindowLimit = 0
    )

    val counter = DenseAdmissionCounter(
      count = 7,
      windowCount = 2,
      windowStart = 1
    )

    val readStorage = DenseAdmission.storageReader(
      slotItemIndexes = Vector(7, 8, 7, 7),
      slotCounts = Vector(2, 100, -3, 0)
    )

    assert(DenseAdmission.countBuffered(bufferedRule, 7, readStorage) == 2L)
    assert(DenseAdmission.countBuffered(directRule, 7, readStorage) == 0L)

    assert(DenseAdmission.windowRemaining(bufferedRule, counter) == 2)
    assert(DenseAdmission.windowRemaining(bufferedRule, counter, 2L) == 0)
    assert(DenseAdmission.windowRemaining(directRule, counter, 2L) == 2)

    assert(!DenseAdmission.canAdmit(bufferedRule, counter, 7, 2L))
    assert(DenseAdmission.canAdmit(bufferedRule, counter, 7, 1L))
    assert(DenseAdmission.canAdmit(directRule, counter, 7, 100L))
    assert(!DenseAdmission.canAdmit(bufferedRule, counter, 8, 0L))
    assert(DenseAdmission.canRelease(bufferedRule, counter, 7))
    assert(!DenseAdmission.canRelease(bufferedRule, counter, 8))

    assert(DenseAdmission.canAdmit(unconfigured, counter, 99, 100L))
    assert(DenseAdmission.canRelease(unconfigured, counter, 99))

    val unlimited = bufferedRule.copy(limit = -1, perWindowLimit = -1)

    assert(DenseAdmission.windowRemaining(unlimited, counter) == -1)
    assert(DenseAdmission.canAdmit(unlimited, counter, 7, 100L))

    assert(DenseAdmission.resolvePerWindowLimit(59, 10) == 9)
    assert(DenseAdmission.resolvePerWindowLimit(59, 60) == 59)
    assert(DenseAdmission.resolvePerWindowLimit(-1, 10) == -1)

    assert(DenseAdmission.windowStartTick(600, 60, 10) == 1)
    assert(DenseAdmission.windowStartTick(601, 60, 10) == 601)

    val previous = DenseAdmissionCounter(
      count = 12,
      windowCount = 3,
      windowStart = 3001,
      pastWindowCounts = Vector(1, 2, 3, 4, 5, 6),
      movedTicks = Vector(1, 2, 600, 3600)
    )

    val rotated =
      DenseAdmission.normalize(bufferedRule, previous, 3601, 60)

    assert(rotated.count == 12)
    assert(rotated.windowCount == 0)
    assert(rotated.windowStart == 3601)
    assert(rotated.pastWindowCounts == Vector(2, 3, 4, 5, 6, 3))
    assert(rotated.movedTicks == Vector(2, 600, 3600))
    assert(DenseAdmission.normalize(bufferedRule, rotated, 3601, 60) == rotated)
    assert(DenseAdmission.normalize(bufferedRule, previous, 3602, 60) == previous)

    val rules = Vector(bufferedRule, directRule, unconfigured)

    val input = DenseAdmissionInput(
      rules = rules,
      counters = Vector.fill(3)(DenseAdmissionCounter.empty),
      tick = 2,
      ticksPerSecond = 60,
      moves = Vector(
        DenseAdmissionMove(source = 0, target = 1),
        DenseAdmissionMove(source = 1, target = 1),
        DenseAdmissionMove(source = 2, target = 0),
        DenseAdmissionMove(source = -1, target = -1)
      )
    )

    val result = DenseAdmission.settle(input)

    assert(result.exists { output =>
      output.incrementedPorts == Vector(1, 0, 1, 1, 2) &&
      output.counters.map(_.count) == Vector(1, 3, 1) &&
      output.counters.map(_.windowCount) == Vector(1, 3, 1) &&
      output.counters(1).movedTicks == Vector(2, 2, 2) &&
      output.dirtyDevices == Set(3, 4)
    })

    assert(DenseAdmission.compile(rules).exists { layout =>
      layout.sourceIndex(3) == 2 &&
      layout.sourceIndex(999) == -1 &&
      layout.devicePorts(3) == Vector(0, 2) &&
      DenseAdmission.canAdmit(layout, input.counters, -1, 7, readStorage) &&
      DenseAdmission.canRelease(layout, input.counters, -1, 7)
    })

    val boundaryInput = input.copy(
      tick = 601,
      counters = Vector.fill(3)(counter),
      moves = Vector.empty
    )

    assert(DenseAdmission.settle(boundaryInput).exists { output =>
      output.counters.map(_.windowCount) == Vector(0, 2, 0) &&
      output.counters.map(_.windowStart) == Vector(601, 1, 601) &&
      output.dirtyDevices == Set(3) &&
      output.incrementedPorts.isEmpty
    })

    val port = DenseAdmissionPort(
      portId = "port-0",
      portGroupId = "input",
      portDefinitionId = "supply",
      itemId = Some("iron"),
      perMinuteLimit = Some(25)
    )

    val snapshot = DenseAdmission.snapshot(bufferedRule, counter, port)

    assert(snapshot.limit.contains(10))
    assert(snapshot.perMinuteLimit.contains(25))
    assert(snapshot.rateWindowCount == 2)

    assert(input.asJson.as[DenseAdmissionInput] == Right(input))
    assert(snapshot.asJson.as[DenseAdmissionSnapshot] == Right(snapshot))

    assert(result.exists { output =>
      output.asJson.as[DenseAdmissionOutput] == Right(output)
    })

    assert(DenseAdmission.settle(input.copy(ticksPerSecond = 0)).isLeft)
    assert(DenseAdmission.settle(input.copy(counters = Vector.empty)).isLeft)
    assert(DenseAdmission.compile(Vector(bufferedRule.copy(windowSeconds = 0))).isLeft)
