package services.simulation.dense

/** 显式预编译拓扑的独立单拍执行器。
  *
  * 相位顺序对齐 MIT 上游 46b0491749740b232f9bc352a1990c6135a6c1b1。
  *
  * advanceRunning -> beforeTransport -> transport -> settleWaiting -> startIdle
  *
  * 外部系统负责提供已解析的供电、环境、准入及状态机条件。
  * 本执行器不推导缺失的生产规则、仓库行为或外部系统状态。
  */
object DenseKernel:

  /** 使用当前运行状态中尚未执行的条件更新序列。
    * 上一拍结束时该序列会被清空。
    */
  def step(
      state: DenseKernelState,
      signals: DenseRecipeSignals
  )(using stages: DenseKernelStages): Either[String, DenseKernelStepResult] =
    step(
      state,
      signals,
      state.recipeTickInput.signalsAfterTransitions
    )

  /** 执行一拍。
    *
    * signals 为当前拍开始时的外部解析结果。
    * signalsAfterTransitions 为当前拍成功状态转换后的条件快照。
    * 同一拍三个加工阶段共享随机样本序列和条件更新序列。
    */
  def step(
      state: DenseKernelState,
      signals: DenseRecipeSignals,
      signalsAfterTransitions: Vector[DenseRecipeSignals]
  )(using stages: DenseKernelStages): Either[String, DenseKernelStepResult] =
    stepWithSettlement(state, signals, signalsAfterTransitions)(
      (input, _) => Right((input, ()))
    ).map(_._1)

  /** 结算完成后、空闲通道开工前，应用设备的计时和配方完成事件。 */
  private[dense] def stepWithSettlement[A](
      state: DenseKernelState,
      signals: DenseRecipeSignals,
      signalsAfterTransitions: Vector[DenseRecipeSignals]
  )(
      settle: (DenseRecipeTickInput, Vector[DenseRecipeEvent]) =>
        Either[String, (DenseRecipeTickInput, A)]
  )(using stages: DenseKernelStages): Either[String, (DenseKernelStepResult, A)] =
    for
      _ <- validateState(state)
      sampleCount <- randomSampleCount(state)

      recipeInput = state.recipeTickInput.copy(
        signals = signals,
        randomValues =
          DenseKernelRandom.samples(state.randomSeed, sampleCount),
        signalsAfterTransitions = signalsAfterTransitions
      )

      advanced <- executeRecipeStage(
        "advanceRunning",
        recipeInput,
        stages.advanceRunning
      )

      afterAdvance = advanced.nextInput(recipeInput)

      // 第一次同步。运行加工后的库存进入传送前处理阶段。
      // 保持原始物理相位，供货、机械臂及周期传送共用当前相位。
      boundary = state.transport.copy(
        storage = afterAdvance.state.storage,
        componentItems = afterAdvance.state.componentItems
      )

      transportInput = stages.beforeTransport(boundary)

      transported = stages.transport(transportInput)

      _ <- validateTransportResult(transportInput, transported)

      // 第二次同步。批量供货及外部传送后的库存立即对等待输出结算可见。
      // 通道进度、运行编号和条件快照均沿用 advanceRunning 的结果。
      waitingInput = afterAdvance.copy(
        state = afterAdvance.state.copy(
          storage = transported.storage,
          componentItems = transported.componentItems
        )
      )

      settled <- executeRecipeStage(
        "settleWaiting",
        waitingInput,
        stages.settleWaiting
      )

      (idleInput, extra) <- settle(settled.nextInput(waitingInput), advanced.events ++ settled.events)

      started <- executeRecipeStage(
        "startIdle",
        idleInput,
        stages.startIdle
      )

      combined = combineRecipeResults(advanced, settled, started)

      nextSeed = DenseKernelRandom.advance(
        state.randomSeed,
        combined.randomValuesConsumed
      )

      // 拍末以全部加工结束后的库存为准。
      // 物流阶段产生的游标单独保存，下一拍继续使用。
      nextTransport = transportInput.copy(
        tick = transportInput.tick + 1,
        storage = combined.state.storage,
        componentItems = combined.state.componentItems,
        cursors = transported.cursors
      )

      nextRecipe = recipeInput.copy(
        tick = recipeInput.tick + 1,
        state = combined.state,
        signals = combined.signals,
        randomValues = Vector.empty,
        signalsAfterTransitions = Vector.empty
      )

      nextState = state.copy(
        transport = nextTransport,
        recipeTickInput = nextRecipe,
        randomSeed = nextSeed
      )
    yield (DenseKernelStepResult(
      tick = recipeInput.tick,
      state = nextState,
      transport = transported,
      recipe = combined
    ), extra)

  private def validateState(
      state: DenseKernelState
  ): Either[String, Unit] =
    val transport = state.transport
    val recipe = state.recipeTickInput

    if transport.tick < 0 then
      Left("transport.tick 必须为非负物理相位")
    else if recipe.tick <= 0 then
      Left("recipeTickInput.tick 必须从模拟第 1 拍开始")
    else if recipe.tick.toLong != transport.tick.toLong + 1L then
      Left(
        s"相位不一致，recipe.tick=${recipe.tick}，transport.tick=${transport.tick}"
      )
    else if recipe.tick == Int.MaxValue then
      Left("模拟拍号已达到 Int 上限")
    else if recipe.standardTickRate <= 0 then
      Left("standardTickRate 必须大于 0")
    else if !DenseKernelRandom.validSeed(state.randomSeed) then
      Left("randomSeed 必须为非零无符号 32 位整数")
    else if transport.storage != recipe.state.storage then
      Left("拍开始时物流库存与加工库存不一致")
    else if transport.componentItems != recipe.state.componentItems then
      Left("拍开始时物流组件物品与加工组件物品不一致")
    else if transport.slotStorage != recipe.slotStorage then
      Left("物流与加工的 slotStorage 映射不一致")
    else if transport.storageComponent != recipe.storageComponent then
      Left("物流与加工的 storageComponent 映射不一致")
    else if transport.components != recipe.components then
      Left("物流与加工的组件成员不一致")
    else if recipe.state.channelStates.size != recipe.channels.size then
      Left("加工通道数量与通道运行状态数量不一致")
    else if recipe.startChannelIndexes.exists(index =>
        index < 0 || index >= recipe.channels.size
      )
    then
      Left("startChannelIndexes 包含无效加工通道索引")
    else
      Right(())

  /** 常规规则按两个通道扫描阶段及实际启动顺序预留样本。
    * 多个独立随机选择组使用规则编译端给出的单拍上界。
    * 预留数量不会改变随机源的实际推进次数。
    */
  private def randomSampleCount(
      state: DenseKernelState
  ): Either[String, Int] =
    val recipe = state.recipeTickInput

    val count = state.randomDrawLimit match
      case Some(limit) =>
        limit.toLong
      case None =>
        recipe.channels.size.toLong * 2L +
          recipe.startChannelIndexes.size.toLong

    if count < 0L then
      Left("randomDrawLimit 不能为负数")
    else if count > Int.MaxValue.toLong then
      Left("单拍随机样本数量超过 Vector 可表示范围")
    else
      Right(count.toInt)

  private def executeRecipeStage(
      name: String,
      input: DenseRecipeTickInput,
      stage: DenseRecipeTickInput => DenseRecipeTickResult
  ): Either[String, DenseRecipeTickResult] =
    val result = stage(input)

    if result.randomValuesConsumed < 0 then
      Left(s"$name 返回了负数随机样本消耗量")
    else if result.randomValuesConsumed > input.randomValues.size then
      Left(
        s"$name 随机样本不足，实际消耗 ${result.randomValuesConsumed}，可用 ${input.randomValues.size}"
      )
    else if result.signalUpdatesConsumed < 0 then
      Left(s"$name 返回了负数条件快照消耗量")
    else if result.signalUpdatesConsumed >
        input.signalsAfterTransitions.size
    then
      Left(s"$name 消耗的条件快照超过本阶段可用数量")
    else if result.state.storage.size != input.state.storage.size then
      Left(s"$name 改变了预编译储藏数量")
    else if result.state.componentItems.size !=
        input.state.componentItems.size
    then
      Left(s"$name 改变了预编译组件数量")
    else if result.state.channelStates.size !=
        input.state.channelStates.size
    then
      Left(s"$name 改变了预编译通道数量")
    else
      Right(result)

  private def validateTransportResult(
      input: DenseTransportInput,
      result: DenseTransportResult
  ): Either[String, Unit] =
    if result.storage.size != input.storage.size then
      Left("transport 改变了预编译储藏数量")
    else if result.componentItems.size != input.componentItems.size then
      Left("transport 改变了预编译组件数量")
    else if result.cursors.size != input.cursors.size then
      Left("transport 改变了预编译路由游标数量")
    else
      Right(())

  private def combineRecipeResults(
      advanced: DenseRecipeTickResult,
      settled: DenseRecipeTickResult,
      started: DenseRecipeTickResult
  ): DenseRecipeTickResult =
    DenseRecipeTickResult(
      state = started.state,
      signals = started.signals,
      events =
        advanced.events ++ settled.events ++ started.events,
      dirtyDeviceIndexes = (
        advanced.dirtyDeviceIndexes ++
          settled.dirtyDeviceIndexes ++
          started.dirtyDeviceIndexes
      ).distinct.sorted,
      dirtyEnvironmentChannels = (
        advanced.dirtyEnvironmentChannels ++
          settled.dirtyEnvironmentChannels ++
          started.dirtyEnvironmentChannels
      ).distinct.sorted,
      randomValuesConsumed =
        advanced.randomValuesConsumed +
          settled.randomValuesConsumed +
          started.randomValuesConsumed,
      signalUpdatesConsumed =
        advanced.signalUpdatesConsumed +
          settled.signalUpdatesConsumed +
          started.signalUpdatesConsumed
    )
