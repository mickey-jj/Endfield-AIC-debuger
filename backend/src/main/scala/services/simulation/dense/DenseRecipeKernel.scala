package services.simulation.dense

import scala.annotation.tailrec
import scala.collection.immutable.BitSet
import scala.collection.immutable.IntMap

/** Dense 加工配方结算。
  *
  * 上游参考提交
  * 46b0491749740b232f9bc352a1990c6135a6c1b1
  *
  * 三个阶段均接受完整不可变状态，并返回新状态及有序事件。
  * tick 默认执行 advanceRunning、settleWaiting、startIdle。
  * run 支持单阶段、指定顺序及重复阶段调用。
  * 本模块不自行递增 tick。
  *
  * 提供编译环境时，每阶段入口根据当前 channelStates 刷新覆盖。
  * 提供者开工、停止运行及电力变化时同步更新环境判定。
  * 未提供编译环境时保留原有外部条件注入路径。
  *
  * providerDemand 和 requestedRecipeIndexes 由外部状态机维护。
  * 电网、环境几何、作物倍率、区域库存及随机数发生器由外层处理。
  *
  * warehouseSubmit 在配方库存结算之后、通道重置之前执行。
  * 设备传输相位由 DenseRecipeSignals 提供。
  * 设备槽遍历顺序由 DenseRecipeTickInput.deviceSlotIndexes 提供。
  * 仓库容量使用输入中已解析的槽容量及容量组限制。
  *
  * 所有计算均为纯函数，外部 I/O 由调用方的 Cats Effect 层处理。
  * DenseStorage 的计数范围为非负 Int。
  */
object DenseRecipeKernel:

  val StartIdle: String = "startIdle"
  val AdvanceRunning: String = "advanceRunning"
  val SettleWaiting: String = "settleWaiting"

  val DefaultPhases: Vector[String] =
    Vector(AdvanceRunning, SettleWaiting, StartIdle)

  private type OccupiedRecipes = Set[(Int, String)]

  private final case class Frame(
      state: DenseRecipeState,
      signals: DenseRecipeSignals,
      environment: Option[DenseRecipeEnvironment.Runtime],
      events: Vector[DenseRecipeEvent],
      dirtyDevices: BitSet,
      dirtyEnvironment: BitSet,
      randomOffset: Int,
      signalOffset: Int
  ):
    def result: DenseRecipeTickResult =
      DenseRecipeTickResult(
        state = state,
        signals = signals,
        events = events,
        dirtyDeviceIndexes = dirtyDevices.toVector,
        dirtyEnvironmentChannels = dirtyEnvironment.toVector,
        randomValuesConsumed = randomOffset,
        signalUpdatesConsumed = signalOffset
      )

    def withEnvironment(
        runtime: DenseRecipeEnvironment.Runtime
    ): Frame =
      copy(
        signals = signals.copy(
          environmentSatisfied = runtime.satisfied
        ),
        environment = Some(runtime)
      )

  def tick(
      input: DenseRecipeTickInput
  ): Either[String, DenseRecipeTickResult] =
    run(input, DefaultPhases)

  def startIdle(
      input: DenseRecipeTickInput
  ): Either[String, DenseRecipeTickResult] =
    run(input, Vector(StartIdle))

  def advanceRunning(
      input: DenseRecipeTickInput
  ): Either[String, DenseRecipeTickResult] =
    run(input, Vector(AdvanceRunning))

  def settleWaiting(
      input: DenseRecipeTickInput
  ): Either[String, DenseRecipeTickResult] =
    run(input, Vector(SettleWaiting))

  def run(
      input: DenseRecipeTickInput,
      phases: Vector[String]
  ): Either[String, DenseRecipeTickResult] =
    initialFrame(input).flatMap { initial =>
      phases
        .foldLeft[Either[String, Frame]](Right(initial)) {
          (accumulator, phase) =>
            accumulator.flatMap { frame =>
              phase match
                case StartIdle =>
                  startIdlePhase(
                    input,
                    refreshEnvironment(input, frame)
                  )

                case AdvanceRunning =>
                  advanceRunningPhase(
                    input,
                    refreshEnvironment(input, frame)
                  )

                case SettleWaiting =>
                  settleWaitingPhase(
                    input,
                    refreshEnvironment(input, frame)
                  )

                case unsupported =>
                  Left(s"Unsupported Dense recipe phase $unsupported.")
            }
        }
        .map(_.result)
    }

  /** 编译环境存在时，以具有正确维度的派生矩阵复用现有输入校验。
    * 外部注入的环境判定不会参与这一模式下的执行。
    * 其他信号、库存、通道状态及需求输入仍由原校验器检查。
    */
  private def initialFrame(
      input: DenseRecipeTickInput
  ): Either[String, Frame] =
    val compiled
        : Either[String, Option[DenseRecipeEnvironment.Runtime]] =
      input.environment match
        case None =>
          Right(None)

        case Some(definition) =>
          definition.compile(input.channels).map(Some(_))

    compiled.flatMap { environment =>
      val validationInput =
        environment match
          case None =>
            input

          case Some(runtime) =>
            val matrix = runtime.satisfied

            input.copy(
              signals = input.signals.copy(
                environmentSatisfied = matrix
              ),
              signalsAfterTransitions =
                input.signalsAfterTransitions.map { signals =>
                  signals.copy(environmentSatisfied = matrix)
                }
            )

      DenseRecipeValidation.validate(validationInput).map { _ =>
        Frame(
          state = input.state,
          signals = input.signals,
          environment = environment,
          events = Vector.empty,
          dirtyDevices = BitSet.empty,
          dirtyEnvironment = BitSet.empty,
          randomOffset = 0,
          signalOffset = 0
        )
      }
    }

  /** 每个阶段都能从独立传入的 Scala 状态恢复环境覆盖。 */
  private def refreshEnvironment(
      input: DenseRecipeTickInput,
      frame: Frame
  ): Frame =
    frame.environment match
      case None =>
        frame

      case Some(runtime) =>
        frame.withEnvironment(
          runtime.refreshAll(
            input.channels,
            frame.state,
            frame.signals
          )
        )

  /** 当前配方的提供者可能变化时，只检查发生转换的通道。 */
  private def refreshEnvironmentChannel(
      frame: Frame,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram
  ): Frame =
    if recipe.environmentProviderIndex < 0 then frame
    else
      frame.environment match
        case None =>
          frame

        case Some(runtime) =>
          frame.withEnvironment(
            runtime.refreshChannel(
              channel,
              frame.state,
              frame.signals
            )
          )

  /** 快照使用与加工阶段相同的覆盖判定。
    * 不消耗随机样本或转换信号，不改变任何输入状态。
    */
  def snapshots(
      input: DenseRecipeTickInput
  ): Either[String, Vector[Option[DenseRecipeSnapshot]]] =
    initialFrame(input).map { initial =>
      val frame = refreshEnvironment(input, initial)

      input.channels.map { channel =>
        val runtime = frame.state.channelStates(channel.index)

        if runtime.isIdle then None
        else
          val recipe = channel.candidates(runtime.recipeIndex)
          val device = frame.signals.devices(channel.deviceIndex)

          val progressing =
            runtime.isRunning &&
              (channel.consumptionChannel ||
                (device.hasPower &&
                  DenseConsumptionAuthorization.resolve(
                    input,
                    frame.state,
                    frame.signals,
                    channel.deviceIndex
                  ))) &&
              frame.signals.environmentSatisfied(channel.index)(
                runtime.recipeIndex
              )

          Some(
            DenseRecipeSnapshot(
              runId = s"dense-recipe-run:${runtime.runId}",
              recipeId = recipe.recipeId,
              recipeType = recipe.recipeType,
              progressTicks = runtime.progressTicks,
              durationTicks = recipe.durationTicks,
              isProgressing = progressing,
              state = runtime.state
            )
          )
      }
    }

  /** startIdle 期间只会增加非空闲通道。
    * 预建同设备配方占用集合，避免每个候选扫描全部兄弟通道。
    * 等待输出的配方同样占用对应设备的配方标识。
    */
  private def occupiedRecipes(
      input: DenseRecipeTickInput,
      frame: Frame
  ): OccupiedRecipes =
    input.channels.iterator.flatMap { channel =>
      val runtime = frame.state.channelStates(channel.index)

      if runtime.isIdle then Iterator.empty
      else
        val recipe = channel.candidates(runtime.recipeIndex)
        Iterator.single((channel.deviceIndex, recipe.recipeId))
    }.toSet

  private def startIdlePhase(
      input: DenseRecipeTickInput,
      initial: Frame
  ): Either[String, Frame] =
    @tailrec
    def loop(
        offset: Int,
        frame: Frame,
        occupied: OccupiedRecipes
    ): Either[String, Frame] =
      if offset >= input.startChannelIndexes.size then
        Right(frame)
      else
        val channelIndex = input.startChannelIndexes(offset)
        val channel = input.channels(channelIndex)

        startChannel(input, frame, channel, occupied) match
          case Left(message) =>
            Left(message)

          case Right(next) =>
            val previousRuntime =
              frame.state.channelStates(channelIndex)

            val nextRuntime =
              next.state.channelStates(channelIndex)

            val nextOccupied =
              if previousRuntime.isIdle && nextRuntime.isRunning then
                val recipe =
                  channel.candidates(nextRuntime.recipeIndex)

                occupied + ((channel.deviceIndex, recipe.recipeId))
              else occupied

            loop(offset + 1, next, nextOccupied)

    if input.startChannelIndexes.isEmpty then Right(initial)
    else loop(0, initial, occupiedRecipes(input, initial))

  private def startChannel(
      input: DenseRecipeTickInput,
      frame: Frame,
      channel: DenseRecipeChannel,
      occupied: OccupiedRecipes
  ): Either[String, Frame] =
    val runtime = frame.state.channelStates(channel.index)
    val signals = frame.signals
    val device = signals.devices(channel.deviceIndex)

    val authorized =
      DenseConsumptionAuthorization.resolve(
        input,
        frame.state,
        signals,
        channel.deviceIndex
      )

    val wholeSecond =
      signals.wholeSecondTick.getOrElse(
        input.tick % input.standardTickRate == 0
      )

    val requestedRecipeIndex =
      if channel.startPolicy == DenseRecipeChannel.State then
        signals.requestedRecipeIndexes(channel.index)
      else -1

    val invalidDemandTick =
      channel.startPolicy == DenseRecipeChannel.EnvironmentDemand &&
        !wholeSecond

    val missingStateRequest =
      channel.startPolicy == DenseRecipeChannel.State &&
        requestedRecipeIndex < 0

    val denied =
      !channel.consumptionChannel &&
        (!device.hasPower || !authorized)

    if invalidDemandTick ||
        missingStateRequest ||
        !runtime.isIdle ||
        !device.transferPhase ||
        denied
    then Right(frame)
    else
      val candidates =
        executableCandidates(
          input,
          frame,
          channel,
          requestedRecipeIndex,
          occupied
        )

      if candidates.isEmpty then Right(frame)
      else
        DenseRecipeSelection
          .select(
            candidates,
            input.randomValues,
            frame.randomOffset
          )
          .flatMap { selected =>
            val nextFrame =
              frame.copy(
                randomOffset =
                  frame.randomOffset + selected.randomValuesConsumed
              )

            commitStart(
              input,
              nextFrame,
              channel,
              selected.candidate
            )
          }

  /** 无概率候选时命中首个可执行配方即停止。
    * 概率路径保留全部可执行概率候选及第一个可执行普通候选。
    * 每个候选独立试算输入，不允许未选中的候选影响库存。
    *
    * 去重豁免只根据当前尝试开工的通道判断。
    * 环境需求策略仍读取状态机提供的 providerDemand。
    */
  private def executableCandidates(
      input: DenseRecipeTickInput,
      frame: Frame,
      channel: DenseRecipeChannel,
      requestedRecipeIndex: Int,
      occupied: OccupiedRecipes
  ): Vector[DenseRecipeSelection.Candidate] =
    val start =
      if requestedRecipeIndex < 0 then 0
      else requestedRecipeIndex

    val end =
      if requestedRecipeIndex < 0 then channel.candidates.size
      else requestedRecipeIndex + 1

    val probabilistic = channel.hasProbabilityCandidates

    val device = frame.signals.devices(channel.deviceIndex)

    val checkDuplicate =
      !channel.consumptionChannel &&
        !channel.projectionChannel &&
        !device.allowDuplicateRecipesAcrossChannels

    @tailrec
    def loop(
        recipeIndex: Int,
        ordinaryFound: Boolean,
        candidates: Vector[DenseRecipeSelection.Candidate]
    ): Vector[DenseRecipeSelection.Candidate] =
      if recipeIndex >= end then candidates
      else
        val recipe = channel.candidates(recipeIndex)

        val skipAdditionalOrdinary =
          probabilistic &&
            ordinaryFound &&
            recipe.probability.isEmpty

        val missingDemand =
          channel.startPolicy == DenseRecipeChannel.EnvironmentDemand &&
            (recipe.environmentProviderIndex < 0 ||
              frame.signals.providerDemand(
                recipe.environmentProviderIndex
              ) == 0)

        val environmentSatisfied =
          frame.signals.environmentSatisfied(channel.index)(recipeIndex)

        val duplicate =
          checkDuplicate &&
            occupied.contains((channel.deviceIndex, recipe.recipeId))

        if skipAdditionalOrdinary ||
            missingDemand ||
            !environmentSatisfied ||
            duplicate
        then
          loop(recipeIndex + 1, ordinaryFound, candidates)
        else
          DenseRecipeInventory.selectInputs(
            input,
            frame.state,
            channel,
            recipe
          ) match
            case None =>
              loop(recipeIndex + 1, ordinaryFound, candidates)

            case Some(reservations) =>
              val candidate = DenseRecipeSelection.Candidate(
                recipeIndex = recipeIndex,
                recipe = recipe,
                reservations = reservations
              )

              if !probabilistic then Vector(candidate)
              else
                loop(
                  recipeIndex + 1,
                  ordinaryFound || recipe.probability.isEmpty,
                  candidates :+ candidate
                )

    loop(start, false, Vector.empty)

  private def commitStart(
      input: DenseRecipeTickInput,
      frame: Frame,
      channel: DenseRecipeChannel,
      candidate: DenseRecipeSelection.Candidate
  ): Either[String, Frame] =
    val recipe = candidate.recipe
    val reservations = candidate.reservations
    val inputItems =
      DenseRecipeItemAmount.fromReservations(reservations)

    val immediate =
      recipe.recipeType == DenseRecipeProgram.ImmediateConsume

    val runId = frame.state.nextRecipeRunId

    if runId == Long.MaxValue then
      Left("Dense recipe runId exceeds the supported Long range.")
    else
      val nextStorage =
        if immediate then
          DenseRecipeInventory.consume(
            input,
            frame.state.storage,
            reservations,
            releaseReserved = false
          )
        else
          DenseRecipeInventory.reserve(
            input,
            frame.state.storage,
            reservations
          )

      val nextComponents =
        if immediate then
          DenseRecipeInventory.refreshComponents(
            input,
            nextStorage,
            frame.state.componentItems,
            reservations.map(_.slotIndex)
          )
        else frame.state.componentItems

      val runtime = DenseRecipeChannelState(
        state = DenseRecipeChannelState.Running,
        recipeIndex = candidate.recipeIndex,
        progressTicks = 0,
        runId = runId,
        reservations =
          if immediate then Some(Vector.empty)
          else Some(reservations),
        inputItems = Some(inputItems)
      )

      val nextState = frame.state.copy(
        storage = nextStorage,
        componentItems = nextComponents,
        channelStates =
          frame.state.channelStates.updated(channel.index, runtime),
        nextRecipeRunId = runId + 1L
      )

      val consumed =
        if immediate && channel.producer then inputItems
        else Vector.empty

      val event =
        createEvent(
          DenseRecipeEvent.Started,
          input,
          channel,
          recipe,
          runtime
        ).copy(
          reservations = reservations,
          inputItems = inputItems,
          warehouseConsumed = consumed
        )

      val committed =
        frame.copy(
          state = nextState,
          events = frame.events :+ event,
          dirtyDevices = frame.dirtyDevices + channel.deviceIndex,
          dirtyEnvironment =
            markEnvironment(frame, channel, recipe)
        )

      Right(
        applySignalUpdate(
          input,
          committed,
          channel,
          recipe
        )
      )

  /** 每个设备首次访问时，按当时的状态锁存本轮消耗许可。
    * 首次访问的通道即使没有运行，也必须先锁存许可。
    * 同设备后续通道复用该许可，电力和环境仍读取当前条件。
    * 锁存结果仅在本次 advanceRunningPhase 内有效。
    */
  private def advanceRunningPhase(
      input: DenseRecipeTickInput,
      initial: Frame
  ): Either[String, Frame] =
    @tailrec
    def loop(
        offset: Int,
        authorizations: IntMap[Boolean],
        frame: Frame
    ): Either[String, Frame] =
      if offset >= input.channels.size then Right(frame)
      else
        val channel = input.channels(offset)
        val device = frame.signals.devices(channel.deviceIndex)

        val (authorized, nextAuthorizations) =
          authorizations.get(channel.deviceIndex) match
            case Some(value) =>
              (value, authorizations)

            case None =>
              val value =
                DenseConsumptionAuthorization.resolve(
                  input,
                  frame.state,
                  frame.signals,
                  channel.deviceIndex
                )

              (
                value,
                authorizations.updated(channel.deviceIndex, value)
              )

        val runtime = frame.state.channelStates(channel.index)

        val next =
          if !runtime.isRunning then Right(frame)
          else
            val recipe = channel.candidates(runtime.recipeIndex)

            val hasPermission =
              channel.consumptionChannel ||
                (device.hasPower && authorized)

            // 同一推进阶段的所有设备共享拍初覆盖，提供者结算不得截断后续设备的最后一拍。
            val coverage = if initial.environment.isDefined then initial.signals else frame.signals
            val environmentSatisfied =
              coverage.environmentSatisfied(channel.index)(
                runtime.recipeIndex
              )

            if !hasPermission || !environmentSatisfied then Right(frame)
            else
              advanceChannel(
                input,
                frame,
                channel,
                recipe,
                runtime
              )

        next match
          case Left(message) =>
            Left(message)

          case Right(nextFrame) =>
            loop(
              offset + 1,
              nextAuthorizations,
              nextFrame
            )

    loop(0, IntMap.empty[Boolean], initial)

  private def advanceChannel(
      input: DenseRecipeTickInput,
      frame: Frame,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram,
      runtime: DenseRecipeChannelState
  ): Either[String, Frame] =
    val progress =
      math.min(
        runtime.progressTicks.toLong + 1L,
        recipe.durationTicks.toLong
      ).toInt

    val reachedDuration = progress >= recipe.durationTicks

    val nextRuntime =
      runtime.copy(
        state =
          if reachedDuration then DenseRecipeChannelState.WaitingOutput
          else DenseRecipeChannelState.Running,
        progressTicks = progress
      )

    val progressedEvent =
      createEvent(
        DenseRecipeEvent.Progressed,
        input,
        channel,
        recipe,
        nextRuntime
      )

    val progressedFrame =
      frame.copy(
        state = frame.state.copy(
          channelStates =
            frame.state.channelStates.updated(channel.index, nextRuntime)
        ),
        events = frame.events :+ progressedEvent,
        dirtyDevices = frame.dirtyDevices + channel.deviceIndex
      )

    if reachedDuration then
      completeChannel(
        input,
        progressedFrame,
        channel,
        recipe,
        nextRuntime
      ).map { completed =>
        val current =
          completed.state.channelStates(channel.index)

        if current.isWaitingOutput &&
            completed.environment.isDefined &&
            recipe.environmentProviderIndex >= 0
        then
          val waiting =
            completed.copy(
              dirtyEnvironment =
                markEnvironment(completed, channel, recipe)
            )

          refreshEnvironmentChannel(
            waiting,
            channel,
            recipe
          )
        else completed
      }
    else Right(progressedFrame)

  /** 等待输出的通道只检查传输相位和输出容量。
    * 不重新检查电力、消耗许可、环境、状态请求或输入可用性。
    * 等待输出期间不会提供环境覆盖。
    */
  private def settleWaitingPhase(
      input: DenseRecipeTickInput,
      initial: Frame
  ): Either[String, Frame] =
    @tailrec
    def loop(
        offset: Int,
        frame: Frame
    ): Either[String, Frame] =
      if offset >= input.channels.size then Right(frame)
      else
        val channel = input.channels(offset)
        val runtime = frame.state.channelStates(channel.index)

        if !runtime.isWaitingOutput then
          loop(offset + 1, frame)
        else
          val recipe = channel.candidates(runtime.recipeIndex)

          completeChannel(
            input,
            frame,
            channel,
            recipe,
            runtime
          ) match
            case Left(message) =>
              Left(message)

            case Right(next) =>
              loop(offset + 1, next)

    loop(0, initial)

  /** 对应上游 tryCompleteRecipe。
    *
    * 输出分配失败时不扣除输入，也不执行设备库存提交。
    * 输出分配成功后依次结算配方库存、生产统计和设备库存提交，
    * 最后重置通道并应用成功转换对应的外部条件及环境覆盖。
    */
  private def completeChannel(
      input: DenseRecipeTickInput,
      frame: Frame,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram,
      runtime: DenseRecipeChannelState
  ): Either[String, Frame] =
    val device = frame.signals.devices(channel.deviceIndex)

    if !device.transferPhase then
      Right(
        blocked(
          input,
          frame,
          channel,
          recipe,
          runtime,
          DenseRecipeEvent.TransferPhaseUnavailable
        )
      )
    else
      val reservations =
        runtime.reservations.getOrElse(Vector.empty)

      val inputItems =
        runtime.inputItems.getOrElse(Vector.empty)

      DenseRecipeInventory.selectOutputs(
        input,
        frame.state,
        channel,
        recipe,
        reservations,
        inputItems
      ) match
        case None =>
          Right(
            blocked(
              input,
              frame,
              channel,
              recipe,
              runtime,
              DenseRecipeEvent.OutputUnavailable
            )
          )

        case Some(plan) =>
          val reserved =
            recipe.recipeType == DenseRecipeProgram.ReservedItem

          val consumedSlots =
            if reserved then reservations.map(_.slotIndex)
            else Vector.empty

          val producedSlots =
            plan.placements.map(_.slotIndex)

          val nextComponents =
            DenseRecipeInventory.refreshComponents(
              input,
              plan.storage,
              frame.state.componentItems,
              consumedSlots ++ producedSlots
            )

          val afterRecipe = frame.state.copy(
            storage = plan.storage,
            componentItems = nextComponents
          )

          val warehouseConsumed =
            if reserved && channel.producer then inputItems
            else Vector.empty

          val warehouseProduced =
            if channel.producer then
              DenseRecipeItemAmount.fromPlacements(plan.placements)
            else Vector.empty

          val outputDeposits =
            if recipe.warehouseOutput &&
                input.regionalDepositsEnabled
            then plan.placements
            else Vector.empty

          val settlement
              : Either[String, DenseRecipeInventory.WarehouseSubmission] =
            if recipe.warehouseSubmit then
              DenseRecipeInventory.submitDeviceInventoryToWarehouse(
                input = input,
                state = afterRecipe,
                deviceIndex = channel.deviceIndex
              )
            else
              Right(
                DenseRecipeInventory.WarehouseSubmission(
                  state = afterRecipe,
                  regionalDeposits = Vector.empty
                )
              )

          settlement.map { submission =>
            val nextRuntime =
              DenseRecipeChannelState.idle(runtime.runId)

            val nextState =
              submission.state.copy(
                channelStates =
                  submission.state.channelStates.updated(
                    channel.index,
                    nextRuntime
                  )
              )

            val regionalDeposits =
              outputDeposits ++ submission.regionalDeposits

            val completedEvent =
              createEvent(
                DenseRecipeEvent.Completed,
                input,
                channel,
                recipe,
                runtime
              ).copy(
                reservations = reservations,
                inputItems = inputItems,
                placements = plan.placements,
                warehouseConsumed = warehouseConsumed,
                warehouseProduced = warehouseProduced,
                regionalDeposits = regionalDeposits
              )

            val committed =
              frame.copy(
                state = nextState,
                events = frame.events :+ completedEvent,
                dirtyDevices =
                  frame.dirtyDevices + channel.deviceIndex,
                dirtyEnvironment =
                  markEnvironment(frame, channel, recipe)
              )

            applySignalUpdate(
              input,
              committed,
              channel,
              recipe
            )
          }

  private def blocked(
      input: DenseRecipeTickInput,
      frame: Frame,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram,
      runtime: DenseRecipeChannelState,
      reason: String
  ): Frame =
    val event =
      createEvent(
        DenseRecipeEvent.Blocked,
        input,
        channel,
        recipe,
        runtime
      ).copy(
        blockedReason = Some(reason)
      )

    frame.copy(events = frame.events :+ event)

  private def markEnvironment(
      frame: Frame,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram
  ): BitSet =
    if recipe.environmentProviderIndex >= 0 then
      frame.dirtyEnvironment + channel.index
    else frame.dirtyEnvironment

  /** 成功转换后先接入外部信号，再计算新运行状态对应的覆盖。
    *
    * 未提供编译环境时完整沿用原有信号替换语义。
    *
    * 存在编译环境时，外部快照仍可以更新设备电力、消耗许可、
    * 传输相位、状态机请求、providerDemand 和整秒判定。
    * 快照中的 environmentSatisfied 始终由本地派生值覆盖。
    *
    * 没有新设备信号时，普通配方转换直接复用原覆盖。
    * 提供者配方转换只检查当前通道。
    * 设备信号可能改变时仅重新检查预建的环境来源通道。
    */
  private def applySignalUpdate(
      input: DenseRecipeTickInput,
      frame: Frame,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram
  ): Frame =
    input.signalsAfterTransitions.lift(frame.signalOffset) match
      case None =>
        refreshEnvironmentChannel(
          frame,
          channel,
          recipe
        )

      case Some(nextSignals) =>
        frame.environment match
          case None =>
            frame.copy(
              signals = nextSignals,
              signalOffset = frame.signalOffset + 1
            )

          case Some(runtime) =>
            val updated =
              frame.copy(
                signals = nextSignals.copy(
                  environmentSatisfied = runtime.satisfied
                ),
                signalOffset = frame.signalOffset + 1
              )

            if nextSignals.devices eq frame.signals.devices then
              refreshEnvironmentChannel(
                updated,
                channel,
                recipe
              )
            else
              refreshEnvironment(input, updated)

  private def createEvent(
      kind: String,
      input: DenseRecipeTickInput,
      channel: DenseRecipeChannel,
      recipe: DenseRecipeProgram,
      runtime: DenseRecipeChannelState
  ): DenseRecipeEvent =
    DenseRecipeEvent(
      kind = kind,
      tick = input.tick,
      deviceIndex = channel.deviceIndex,
      channelIndex = channel.index,
      channelId = channel.channelId,
      recipeIndex = runtime.recipeIndex,
      recipeId = recipe.recipeId,
      runId = runtime.runId,
      progressTicks = runtime.progressTicks
    )
