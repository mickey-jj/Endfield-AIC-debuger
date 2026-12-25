package services.simulation.dense

/** 可独立运行的纯函数装配测试。
  *
  * 使用确定性阶段测试替身验证库存、组件、相位、游标及随机状态传递。
  * 不依赖上游中间状态，不实现实际生产、仓库或供电算法。
  */
object DenseKernelSmokeTest:

  private val signals: DenseRecipeSignals =
    DenseRecipeSignals.enabled(
      channels = Vector.empty,
      deviceCount = 0
    )

  private val storage: Vector[DenseStorage] =
    Vector(
      DenseStorage(item = 0, count = 8, reserved = 0),
      DenseStorage(item = 0, count = 2, reserved = 0)
    )

  private val transportInput: DenseTransportInput =
    DenseTransportInput(
      tick = 0,
      edges = Vector.empty,
      groupPorts = Vector.empty,
      nodes = Vector.empty,
      storage = storage,
      slotStorage = Vector(0, 1),
      slotLocks = Vector(-1, -1),
      slotDomains = Vector(0, 0),
      itemDomains = Vector(0, 0),
      slotCapacityGroups = Vector(-1, -1),
      capacityGroupStorage = Vector.empty,
      capacityGroupLimits = Vector.empty,
      warehouseSlots = Vector(-1, -1),
      cursors = Vector(0),
      components = Vector(Vector(0), Vector(1)),
      storageComponent = Vector(0, 1),
      componentItems = Vector(0, 0),
      slotIgnoreStock = Vector(false, false),
      slotCapacities = Some(Vector(100L, 100L))
    )

  private val recipeInput: DenseRecipeTickInput =
    DenseRecipeTickInput(
      tick = 1,
      standardTickRate = 20,
      channels = Vector.empty,
      startChannelIndexes = Vector.empty,
      state = DenseRecipeState.initial(
        storage = storage,
        componentItems = Vector(0, 0),
        channelCount = 0
      ),
      signals = signals,
      slotStorage = transportInput.slotStorage,
      slotNodeIndexes = Vector(0, 1),
      slotLocks = transportInput.slotLocks,
      slotDomains = transportInput.slotDomains,
      itemDomains = transportInput.itemDomains,
      slotCapacityGroups = transportInput.slotCapacityGroups,
      capacityGroupStorage = transportInput.capacityGroupStorage,
      capacityGroupLimits = transportInput.capacityGroupLimits,
      warehouseSlots = transportInput.warehouseSlots,
      components = transportInput.components,
      storageComponent = transportInput.storageComponent,
      slotIgnoreStock = transportInput.slotIgnoreStock,
      slotCapacities = Vector(100, 100)
    )

  private def recipeResult(
      input: DenseRecipeTickInput,
      updated: DenseRecipeState,
      consumed: Int = 0
  ): DenseRecipeTickResult =
    DenseRecipeTickResult(
      state = updated,
      signals = input.signals,
      events = Vector.empty,
      dirtyDeviceIndexes = Vector.empty,
      dirtyEnvironmentChannels = Vector.empty,
      randomValuesConsumed = consumed,
      signalUpdatesConsumed = 0
    )

  private def advanceRunning(
      input: DenseRecipeTickInput
  ): DenseRecipeTickResult =
    val expectedSource = if input.tick == 1 then 8 else 6
    val expectedDestination = if input.tick == 1 then 2 else 4

    assert(input.state.storage(0).count == expectedSource)
    assert(input.state.storage(1).count == expectedDestination)
    assert(input.state.nextRecipeRunId == input.tick.toLong)

    val source = input.state.storage(0)

    val updated = input.state.copy(
      storage = input.state.storage.updated(
        0,
        source.copy(count = source.count - 1)
      )
    )

    if input.tick == 1 then
      assert(
        input.randomValues.headOption.contains(
          (0x40aec71fL - 1L).toDouble / 4294967295.0
        )
      )
      recipeResult(input, updated, consumed = 1)
    else
      recipeResult(input, updated)

  private def transportStage(
      input: DenseTransportInput
  ): DenseTransportResult =
    assert(input.tick == 0 || input.tick == 1)
    assert(input.cursors == Vector(input.tick))

    val expectedSource = if input.tick == 0 then 7 else 5
    assert(input.storage(0).count == expectedSource)

    val source = input.storage(0)
    val destination = input.storage(1)

    val transported = input.storage
      .updated(0, source.copy(count = source.count - 1))
      .updated(1, destination.copy(count = destination.count + 1))

    DenseTransportResult(
      storage = transported,
      cursors = Vector(input.tick + 1),
      moves = Vector.empty,
      componentItems = input.componentItems
    )

  private def settleWaiting(
      input: DenseRecipeTickInput
  ): DenseRecipeTickResult =
    val expectedDestination = if input.tick == 1 then 3 else 5

    assert(input.state.storage(1).count == expectedDestination)

    val destination = input.state.storage(1)

    val updated = input.state.copy(
      storage = input.state.storage.updated(
        1,
        destination.copy(count = destination.count + 1)
      )
    )

    recipeResult(input, updated)

  private def startIdle(
      input: DenseRecipeTickInput
  ): DenseRecipeTickResult =
    val expectedDestination = if input.tick == 1 then 4 else 6
    assert(input.state.storage(1).count == expectedDestination)

    val updated = input.state.copy(
      nextRecipeRunId = input.state.nextRecipeRunId + 1L
    )

    if input.tick == 1 then
      assert(input.randomValues.size == 3)
      assert(
        input.randomValues.headOption.contains(
          (0x91e00c19L - 1L).toDouble / 4294967295.0
        )
      )
      recipeResult(input, updated, consumed = 1)
    else
      recipeResult(input, updated)

  private given stages: DenseKernelStages =
    new DenseKernelStages(
      advanceRunning = advanceRunning,
      transport = transportStage,
      settleWaiting = settleWaiting,
      startIdle = startIdle
    )

  def main(args: Array[String]): Unit =
    val initial = DenseKernelState.initial(
      transport = transportInput,
      recipeTickInput = recipeInput,
      randomDrawLimit = Some(4)
    )

    assert(initial.transport.tick == 0)
    assert(initial.recipeTickInput.tick == 1)
    assert(initial.randomSeed == 0x6d2b79f5L)

    assert(
      DenseKernelRandom.nextSeed(0x6d2b79f5L) == 0x40aec71fL
    )
    assert(
      DenseKernelRandom.nextSeed(0x40aec71fL) == 0x91e00c19L
    )

    val completed = for
      first <- DenseKernel.step(initial, signals)

      _ = assert(first.tick == 1)
      _ = assert(first.state.transport.tick == 1)
      _ = assert(first.state.recipeTickInput.tick == 2)
      _ = assert(first.state.transport.cursors == Vector(1))
      _ = assert(first.transport.storage.map(_.count) == Vector(6, 3))
      _ = assert(first.state.transport.storage.map(_.count) == Vector(6, 4))
      _ = assert(first.recipe.randomValuesConsumed == 2)
      _ = assert(first.state.randomSeed == 0x91e00c19L)
      _ = assert(first.state.recipeTickInput.randomValues.isEmpty)
      _ = assert(
        first.state.transport.storage ==
          first.state.recipeTickInput.state.storage
      )

      // 第二拍只使用第一拍返回的状态及新的外部条件。
      second <- DenseKernel.step(
        first.state,
        signals.copy(wholeSecondTick = Some(false))
      )
    yield second

    assert(completed.isRight, completed.toString)

    completed.foreach { second =>
      assert(second.tick == 2)
      assert(second.state.transport.tick == 2)
      assert(second.state.recipeTickInput.tick == 3)
      assert(second.state.transport.cursors == Vector(2))
      assert(second.state.transport.storage.map(_.count) == Vector(4, 6))
      assert(second.state.recipeTickInput.state.nextRecipeRunId == 3L)
      assert(second.recipe.randomValuesConsumed == 0)
      assert(second.state.randomSeed == 0x91e00c19L)
      assert(second.recipe.signals.wholeSecondTick.contains(false))
      assert(
        second.state.transport.storage ==
          second.state.recipeTickInput.state.storage
      )
      assert(
        second.state.transport.componentItems ==
          second.state.recipeTickInput.state.componentItems
      )
    }

    assert(initial.transport.storage.map(_.count) == Vector(8, 2))
    assert(initial.transport.cursors == Vector(0))
    assert(initial.randomSeed == DenseKernelRandom.InitialSeed)

    val misaligned = initial.copy(
      transport = initial.transport.copy(tick = 1)
    )

    assert(DenseKernel.step(misaligned, signals).isLeft)
