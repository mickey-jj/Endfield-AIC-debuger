package services.simulation.dense

import cats.effect.IO
import io.circe.Json
import io.circe.syntax.*
import io.circe.parser.parse
import scala.util.boundary
import scala.util.boundary.break
import DenseCultivation.Plots
import services.simulation.utils.{SummaryAccumulator, TraceExtractor}

private[simulation] object DenseSimulation:
  def checked[A](value: Either[String, A]): IO[A] =
    IO.fromEither(value.left.map(message => new IllegalArgumentException(message)))

  def catalog: IO[Json] =
    DenseBlueprintCompiler.readCatalogText.flatMap(text =>
      IO.fromEither(parse(text.stripPrefix("\uFEFF"))))

  private final case class Step(
      result: DenseKernelStepResult,
      counters: Vector[DenseAdmissionCounter],
      plots: Plots, purifiers: Vector[DensePurifier], manual: Vector[DenseRecipeEvent]
  )

  private def stepOnce(
      assembly: DenseNativeRunAssembly.Assembly,
      layout: DenseAdmissionLayout,
      counters: Vector[DenseAdmissionCounter],
      tick: Int,
      state: DenseKernelState,
      plots: Plots,
      purifiers: Vector[DensePurifier],
      powerOverrides: Vector[(Int, Boolean)] = Vector.empty
  ): Either[String, Step] =
    val rate = assembly.recipe.standardTickRate
    val physicalTick = state.transport.tick
    val seed = state.recipeTickInput.signals
    val admission = assembly.admission

    val signals = seed.copy(
      devices = seed.devices.zip(assembly.devicePeriods).map {
        case (device, period) =>
          device.copy(transferPhase = period <= 1 || physicalTick % period == 0)
      },
      wholeSecondTick = Some(physicalTick % rate == 0)
    )

    val effectiveSignals =
      if powerOverrides.isEmpty then signals
      else
        val overridden = powerOverrides.foldLeft(signals.devices) { case (devices, (index, hasPower)) =>
          if index >= 0 && index < devices.length then
            devices.updated(index, devices(index).copy(hasPower = hasPower))
          else devices
        }
        signals.copy(devices = overridden)

    for
      normalized <- DenseAdmission.normalize(layout, counters, tick, rate)
      snapshot = DenseTransportAdmissionInput(
        rules = admission.transportRules,
        counters = normalized.counters.map(counter =>
          DenseTransportAdmissionCounter(counter.count, counter.windowCount)
        ),
        targets = admission.targets,
        sources = admission.sources
      )
      allow = Option.when(admission.transportRules.nonEmpty)(
        DenseTransportAdmission.allow(snapshot)
      )
      manual = purifiers.map(p => p.advance(effectiveSignals.devices(p.device).hasPower, rate))
      (result, changed) <- boundary[Either[String, (DenseKernelStepResult, Plots)]]:
        def recipeResult(
            value: Either[String, DenseRecipeTickResult]
        ): DenseRecipeTickResult =
          value match
            case Left(message) => break(Left(message))
            case Right(current) => current

        given stages: DenseKernelStages = new DenseKernelStages(
          advanceRunning = recipe =>
            recipeResult(DenseRecipeKernel.advanceRunning(recipe)),
          transport = input =>
            allow match
              case None         => DenseTransport.run(input)
              case Some(permit) => DenseTransport.run(input, permit),
          settleWaiting = recipe =>
            recipeResult(DenseRecipeKernel.settleWaiting(recipe)),
          startIdle = recipe =>
            recipeResult(DenseRecipeKernel.startIdle(recipe)),
          beforeTransport = input =>
            val supplied = DenseBatchSources.run(DenseBatchSources.deliver(input, manual.map(_._2)), assembly.sources, rate)
            if assembly.vents.isEmpty then supplied else
              val due = assembly.vents.flatMap { source =>
                val period = 60L * rate
                val n = tick.toLong * source.itemsPerMinute / period - (tick-1L) * source.itemsPerMinute / period
                Option.when(n>0)(source.copy(itemsPerMinute=n.toInt))
              }
              DenseBatchSources.deliver(supplied,due)
        )

        val advanced = plots.map(_.advance(if tick == 1 then 0.0 else 1.0 / rate))
        val prepared = state.copy(recipeTickInput = DenseCultivation.withYield(state.recipeTickInput, advanced))
        DenseKernel.stepWithSettlement(prepared, effectiveSignals, Vector.empty) { (input, events) =>
          DenseCultivation.settle(input, events, advanced, physicalTick.toDouble / rate)
        }
      moves = result.transport.moves.map { movement =>
        DenseAdmissionMove(
          source = admission.sources(movement.edge),
          target = admission.targets(movement.edge)
        )
      }
      settled <- DenseAdmission.recordMoves(layout, normalized, moves, tick)
    yield Step(DenseClearance.settle(result, assembly.clearances), settled.counters, changed,
      manual.map(_._1), purifiers.flatMap(_.production(assembly, state, result)))

  private def buildTraceContext(
      assembly: DenseNativeRunAssembly.Assembly,
      targetEntityIds: Set[String]
  ): TraceExtractor.Context =
    val topology = assembly.topology
    val runtime = assembly.runtime
    val entityByDeviceId = topology.devices.map { (id, dev) => id -> dev.sourceEntityId }
    val entityByDeviceIndex = runtime.deviceOrder.map(id => entityByDeviceId.getOrElse(id, ""))
    val slotCapacities = assembly.transport.slotCapacities.getOrElse(Vector.empty)

    val edges = runtime.edgeOrder.zipWithIndex.map { case (edgeId, edgeIdx) =>
      val edge = runtime.transferEdges(edgeId)
      val srcNode = runtime.nodes(edge.sourceNodeId)
      val dstNode = runtime.nodes(edge.targetNodeId)
      val srcPort = topology.ports.get(edge.sourcePortId)
      val dstPort = topology.ports.get(edge.targetPortId)
      val srcEntity = entityByDeviceId.getOrElse(srcNode.deviceId, "")
      val dstEntity = entityByDeviceId.getOrElse(dstNode.deviceId, "")
      val transportEdge = assembly.transport.edges(edgeIdx)
      val srcSlot = assembly.transport.nodes.lift(transportEdge.sourceNode).flatMap(_.slots.headOption).getOrElse(-1)
      val dstSlot = assembly.transport.nodes.lift(transportEdge.targetNode).flatMap(_.slots.headOption).getOrElse(-1)
      val srcStorage = if srcSlot >= 0 then assembly.slotStorage(srcSlot) else -1
      val dstStorage = if dstSlot >= 0 then assembly.slotStorage(dstSlot) else -1
      val dstDomain = if dstSlot >= 0 then assembly.transport.slotDomains.lift(dstSlot).getOrElse(0) else 0
      val dstCap = if dstSlot >= 0 then slotCapacities.lift(dstSlot).getOrElse(0L) else 0L
      val capGroup = if dstStorage >= 0 then assembly.transport.slotCapacityGroups.lift(dstStorage).getOrElse(-1) else -1
      val capGroupLimit = if capGroup >= 0 then assembly.transport.capacityGroupLimits.lift(capGroup).getOrElse(0) else 0
      val capGroupStorages = if capGroup >= 0 then assembly.transport.capacityGroupStorage.lift(capGroup).getOrElse(Vector.empty) else Vector.empty
      val admIdx = assembly.admission.targets.lift(edgeIdx).getOrElse(-1)
      val admRule = if admIdx >= 0 then assembly.admission.transportRules.lift(admIdx) else None
      TraceExtractor.EdgeMeta(
        edgeIndex = edgeIdx,
        sourceEntityId = srcEntity,
        targetEntityId = dstEntity,
        sourcePortKey = srcPort.fold("")(p => s"${p.portGroupId}:${p.portDefinitionId}"),
        targetPortKey = dstPort.fold("")(p => s"${p.portGroupId}:${p.portDefinitionId}"),
        sourceSlotIndex = srcSlot,
        targetSlotIndex = dstSlot,
        sourceStorageIndex = srcStorage,
        targetStorageIndex = dstStorage,
        targetSlotDomain = dstDomain,
        targetSlotCapacity = dstCap,
        targetCapacityGroup = capGroup,
        targetCapacityGroupLimit = capGroupLimit,
        targetCapacityGroupStorages = capGroupStorages,
        targetPriorityGroup = dstPort.map(_.priorityGroup),
        sourcePriorityGroup = srcPort.map(_.priorityGroup),
        admissionTargetIndex = admIdx,
        admissionLimit = admRule.map(_.limit).getOrElse(-1),
        admissionPerWindowLimit = admRule.map(_.perWindowLimit).getOrElse(-1)
      )
    }

    val channels = assembly.recipe.channels.map { ch =>
      TraceExtractor.ChannelMeta(
        channelIndex = ch.index,
        deviceEntityId = entityByDeviceIndex.lift(ch.deviceIndex).getOrElse(""),
        channelId = ch.channelId,
        producer = ch.producer,
        consumptionChannel = ch.consumptionChannel,
        transportPeriodTicks = ch.transportPeriodTicks,
        ingredientSlotIndexes = ch.ingredientSlotIndexes,
        candidates = ch.candidates.map { r =>
          TraceExtractor.RecipeMeta(
            recipeId = r.recipeId,
            inputs = r.inputs.filter(i => i.kind == DenseRecipeItemRule.Exact && i.value >= 0).map(i => i.value -> i.amount)
          )
        }
      )
    }

    TraceExtractor.buildContext(
      targetEntityIds = targetEntityIds,
      itemIds = assembly.itemIds,
      itemDomains = assembly.transport.itemDomains,
      slotStorage = assembly.slotStorage,
      slotIgnoreStock = assembly.ignoreStock,
      slotLocks = assembly.transport.slotLocks,
      edges = edges,
      channels = channels
    )

  private def buildSummaryConfig(
      assembly: DenseNativeRunAssembly.Assembly,
      catalog: Json,
      blueprint: Json
  ): SummaryAccumulator.Config =
    val rate = assembly.recipe.standardTickRate
    val topology = assembly.topology
    val runtime = assembly.runtime
    val defsById = catalog.hcursor.downField("definitions").focus.flatMap(_.asArray).toVector.flatten
      .flatMap(j => j.hcursor.get[String]("id").toOption.map(_ -> j)).toMap
    val transportByDef = catalog.hcursor.downField("transportByDefinitionId").focus.flatMap(_.asObject)
      .map(_.toMap).getOrElse(Map.empty)
    val channelsByDevice = assembly.recipe.channels.groupBy(_.deviceIndex)
    val deviceIndexMap = runtime.deviceOrder.zipWithIndex.toMap
    val slotIndexByViewId = runtime.slotOrder.zipWithIndex.toMap

    val devices = topology.deviceOrder.flatMap(topology.devices.get).filter(_.sourceEntityId.nonEmpty).zipWithIndex.map {
      case (device, outIdx) =>
        val defJson = defsById.get(device.definitionId)
        val tags = defJson.flatMap(_.hcursor.get[Set[String]]("tags").toOption).getOrElse(Set.empty)
        val powerDemand = assembly.powerByDevice.get(device.id).map(_.demand).getOrElse(0.0)
        val transportCap = transportByDef.get(device.definitionId)
          .flatMap(_.hcursor.get[Double]("durationSeconds").toOption)
          .filter(_ > 0.0)
          .map(60.0 / _)
        val isTransport = transportCap.isDefined
        // Include gas_pump_1 in collection/producer stats per Contract A
        val producer = tags.contains("Producer")
        val runtimeDevIdx = deviceIndexMap.getOrElse(device.id, -1)
        val devChannels = if runtimeDevIdx >= 0 then channelsByDevice.getOrElse(runtimeDevIdx, Vector.empty) else Vector.empty
        val ingSlots = devChannels.flatMap(_.ingredientSlotIndexes).distinct
        val recipes =
          if !producer || isTransport then Vector.empty
          else
            devChannels
              .filter(ch => !ch.consumptionChannel && ch.transportPeriodTicks == 0)
              .flatMap(_.candidates)
              .map(_.inputs.filter(i => i.kind == DenseRecipeItemRule.Exact && i.value >= 0).map(i => i.value -> i.amount))
              .filter(_.nonEmpty)
        val nodes = runtime.nodeIdsByDeviceId.getOrElse(device.id, Vector.empty).flatMap(runtime.nodes.get)
        val allViewSlots = nodes.flatMap(_.slotIds).flatMap(slotIndexByViewId.get).distinct
        SummaryAccumulator.DeviceMeta(
          index = outIdx,
          entityId = device.sourceEntityId,
          definitionId = device.definitionId,
          powerDemand = powerDemand,
          producer = producer,
          isTransport = isTransport,
          transportCapacityPerMin = transportCap,
          isStorager = device.definitionId == "storager_1",
          ingredientSlotIndexes = ingSlots,
          storageSlotIndexes = allViewSlots,
          recipes = recipes
        )
    }

    val devIdxByEntity = devices.map(d => d.entityId -> d.index).toMap
    val (supply, demand) = topology.connections.foldLeft(
      (Map.empty[String, Vector[String]], Map.empty[String, Vector[String]])
    ) { case ((sup, dem), edge) =>
      val from = topology.devices.get(edge.sourceDeviceId).map(_.sourceEntityId).getOrElse("")
      val to = topology.devices.get(edge.targetDeviceId).map(_.sourceEntityId).getOrElse("")
      if from.isEmpty || to.isEmpty then (sup, dem)
      else (
        sup.updated(to, sup.getOrElse(to, Vector.empty) :+ from),
        dem.updated(from, dem.getOrElse(from, Vector.empty) :+ to)
      )
    }

    val finiteWarehouse =
      blueprint.hcursor.downField("aicWarehouse").focus.exists(!_.isNull) ||
      blueprint.hcursor.downField("entities").focus.flatMap(_.asObject).exists { objs =>
        objs.values.exists(_.hcursor.downField("config").downField("aicWarehouse90000").focus.exists(_.isArray))
      }

    val areas = blueprint.hcursor.downField("aicAreas").focus.flatMap(_.asArray).toVector.flatten.flatMap { areaJson =>
      for
        name <- areaJson.hcursor.get[String]("name").toOption
        ids <- areaJson.hcursor.get[Vector[String]]("ids").toOption
      yield SummaryAccumulator.AreaMeta(name, ids.toSet)
    }

    SummaryAccumulator.Config(
      rate = rate,
      finiteWarehouse = finiteWarehouse,
      warehouseCap = 90000,
      itemIds = assembly.itemIds,
      devices = devices,
      deviceIndexByEntity = devIdxByEntity,
      supply = supply,
      demand = demand,
      areas = areas
    )

  /** 两个入口共用同一条逐拍路径。调用者只保留需要的汇总值。
    *
    * schedule 是按拍生效的供电覆盖（调试器口径）：(tick, entityId, hasPower)。
    * 生效后持续到下一次覆盖；帧内 powerStatus 同步改写，模拟本身按
    * signals.hasPower 推进。无 schedule 时与上游逐拍完全一致。
    */
  def fold[A](
      assembly: DenseNativeRunAssembly.Assembly,
      catalog: Json,
      seconds: Int,
      initial: A,
      schedule: Vector[(Int, String, Boolean)] = Vector.empty,
      diagnostics: Boolean = false,
      traceEntityIds: Set[String] = Set.empty
  )(
      consume: (A, Json) => IO[A]
  ): IO[A] = IO.defer {
    val rate = assembly.recipe.standardTickRate
    val emitter = new DenseFrameEmitter(assembly)
    val deviceIndexes = assembly.runtime.deviceOrder.zipWithIndex.toMap
    val entityByDeviceId = assembly.topology.devices.map { (id, dev) => id -> dev.sourceEntityId }
    val entityByDeviceIndex = assembly.runtime.deviceOrder.map(id => entityByDeviceId.getOrElse(id, ""))
    val scheduleByTick = schedule
      .groupBy(_._1)
      .view.mapValues(changes => changes.map(change => (deviceIndexes.getOrElse(change._2, -1), change._3)))
      .toMap
    val traceCtx = Option.when(traceEntityIds.nonEmpty)(buildTraceContext(assembly, traceEntityIds))

    def attachTrace(
        frame: Json,
        state: DenseKernelState,
        moves: Vector[DenseMovement],
        events: Vector[DenseRecipeEvent],
        counters: Vector[DenseAdmissionCounter],
        overrides: Vector[(Int, Boolean)]
    ): Json =
      traceCtx match
        case None => frame
        case Some(ctx) =>
          val overrideMap = overrides.toMap
          val storageCells = state.transport.storage.map(c => TraceExtractor.StorageCell(c.item, c.count, c.reserved))
          val moveInfos = moves.map(m => TraceExtractor.MoveInfo(m.edge, m.item))
          val recipeInfos = events.map { ev =>
            TraceExtractor.RecipeEventInfo(
              kind = ev.kind,
              deviceEntityId = entityByDeviceIndex.lift(ev.deviceIndex).getOrElse(""),
              channelId = ev.channelId,
              recipeId = ev.recipeId,
              blockedReason = ev.blockedReason
            )
          }
          val channelStatuses = state.recipeTickInput.state.channelStates.zipWithIndex.map {
            case (cs, idx) => idx -> cs.state
          }.toMap
          val poweredByEntity = entityByDeviceIndex.zipWithIndex.map { case (eid, idx) =>
            val basePower = state.recipeTickInput.signals.devices.lift(idx).forall(_.hasPower)
            eid -> overrideMap.getOrElse(idx, basePower)
          }.toMap
          val admInfos = counters.map(c => TraceExtractor.AdmissionInfo(c.count, c.windowCount))
          val traces = TraceExtractor.extract(ctx, storageCells, moveInfos, recipeInfos, channelStatuses, poweredByEntity, admInfos)
          frame.mapObject(_.add("traces", Json.fromJsonObject(traces)))

    def trace(frame: Json, events: Vector[DenseRecipeEvent]): Json =
      if !diagnostics then frame
      else
        def amounts(items: Vector[DenseRecipeItemAmount]) =
          items.map(i => Json.arr(assembly.itemIds(i.itemIndex).asJson,i.amount.asJson)).asJson
        val changes = events.filter(e => e.kind==DenseRecipeEvent.Completed ||
          e.warehouseConsumed.nonEmpty || e.warehouseProduced.nonEmpty)
        frame.mapObject(_.add("commits",changes.map(e => Json.obj(
          "id" -> assembly.runtime.deviceOrder(e.deviceIndex).asJson,
          "channel" -> e.channelId.asJson, "recipe" -> e.recipeId.asJson,
          "completed" -> (e.kind==DenseRecipeEvent.Completed).asJson,
          "output" -> amounts(e.warehouseProduced), "input" -> amounts(e.warehouseConsumed))).asJson))
    def loop(layout: DenseAdmissionLayout, tick: Int, state: DenseKernelState,
        stats: DenseWarehouseStats, counters: Vector[DenseAdmissionCounter], plots: Plots,
        moves: Vector[DenseMovement], previousItems: Vector[String],
        powerState: Map[Int, Boolean], acc: A, committed: Vector[DenseRecipeEvent], purifiers: Vector[DensePurifier]): IO[A] = IO.defer {
      val applied = scheduleByTick.get(tick).fold(powerState)(changes =>
        changes.foldLeft(powerState) { case (current, (index, hasPower)) =>
          if index >= 0 then current.updated(index, hasPower) else current
        })
      val overrides = applied.toVector
      for
        snapshots <- checked(DenseRecipeKernel.snapshots(state.recipeTickInput))
        raw = emitter.frame(tick, state, moves, snapshots, stats, counters, plots)
        patched = patchPowerStatus(assembly, raw, overrides)
        // 上游按差量更新仓库对象。已出现的物品保留原顺序，同拍新增按目录顺序追加。
        warehouse = patched.hcursor.downField("warehouseStats").downField("items")
        items = warehouse.focus.flatMap(_.asObject).getOrElse(io.circe.JsonObject.empty)
        order = (previousItems.filter(items.contains) ++ items.keys).distinct
        frame = warehouse.withFocus(_ => Json.fromFields(order.flatMap(key =>
          items(key).map(key -> _)))).top.getOrElse(patched)
        withCommits = trace(frame, committed)
        finalFrame = attachTrace(withCommits, state, moves, committed, counters, overrides)
        updated <- consume(acc, finalFrame)
        result <- if tick >= seconds * rate then IO.pure(updated)
          else checked(stepOnce(assembly, layout, counters, tick + 1, state, plots, purifiers, overrides)).flatMap { step =>
            val events = step.result.recipe.events ++ step.manual
            val produced = events.flatMap(_.warehouseProduced).filter(_.amount > 0L).map(e => e.itemIndex -> e.amount)
            val consumed = events.flatMap(_.warehouseConsumed).filter(_.amount > 0L).map(e => e.itemIndex -> e.amount)
            val next = DenseWarehouseStats.commit(stats, tick + 1, produced, consumed, math.max(1, rate * 60))
            loop(layout, tick + 1, step.result.state, next, step.counters, step.plots,
              step.result.transport.moves, order, applied, updated, events, step.purifiers)
          }
      yield result
    }
    for
      _ <- checked(Either.cond(seconds > 0 && seconds.toLong * rate < Int.MaxValue, (), "仿真拍数超出整数范围"))
      layout <- checked(DenseAdmission.compile(assembly.admission.rules))
      plots <- checked(DenseCultivation.compile(assembly, catalog))
      result <- loop(layout, 0, DenseKernelState.initial(assembly.transport, assembly.recipe),
        DenseWarehouseStats.initial(assembly.itemIds.size), layout.initialCounters, plots,
        Vector.empty, Vector.empty, Map.empty, initial, Vector.empty, assembly.purifiers)
    yield result
  }

  /**
   * Zero-frame-serialization fold used by summaryOnly mode.
   * Executes the exact same stepOnce loop as fold() and feeds typed snapshots directly
   * into the pure immutable SummaryAccumulator.
   */
  def foldSummary(
      assembly: DenseNativeRunAssembly.Assembly,
      catalog: Json,
      blueprint: Json,
      seconds: Int,
      schedule: Vector[(Int, String, Boolean)] = Vector.empty
  )(
      onProgress: (Int, Int, Long) => IO[Unit]
  ): IO[(Long, SummaryAccumulator.State)] = IO.defer {
    val rate = assembly.recipe.standardTickRate
    val lastTick = seconds * rate
    val config = buildSummaryConfig(assembly, catalog, blueprint)
    val initialSummary = SummaryAccumulator.initial(config)
    val deviceIndexes = assembly.runtime.deviceOrder.zipWithIndex.toMap
    val entityByDeviceId = assembly.topology.devices.map { (id, dev) => id -> dev.sourceEntityId }
    val entityByDeviceIndex = assembly.runtime.deviceOrder.map(id => entityByDeviceId.getOrElse(id, ""))
    val channelsByRuntimeDevice = assembly.recipe.channels.groupBy(_.deviceIndex)
    val slotOwnerByView = assembly.runtime.slotOrder.indices.toVector.map { viewIdx =>
      val view = assembly.runtime.slots(assembly.runtime.slotOrder(viewIdx))
      val node = assembly.runtime.nodes(view.nodeId)
      entityByDeviceId.getOrElse(node.deviceId, "")
    }
    val deviceIdByEntity = assembly.topology.deviceOrder
      .flatMap(assembly.topology.devices.get)
      .filter(_.sourceEntityId.nonEmpty)
      .map(d => d.sourceEntityId -> d.id)
      .toMap
    val deviceRuntimeIndexes = config.devices.map { meta =>
      val devId = deviceIdByEntity.getOrElse(meta.entityId, "")
      deviceIndexes.getOrElse(devId, -1)
    }
    val scheduleByTick = schedule
      .groupBy(_._1)
      .view.mapValues(changes => changes.map(change => (deviceIndexes.getOrElse(change._2, -1), change._3)))
      .toMap

    def makeSnapshot(
        tick: Int,
        state: DenseKernelState,
        moves: Vector[DenseMovement],
        snapshots: Vector[Option[DenseRecipeSnapshot]],
        stats: DenseWarehouseStats,
        committed: Vector[DenseRecipeEvent],
        applied: Map[Int, Boolean]
    ): SummaryAccumulator.TickSnapshot =
      val storage = state.transport.storage
      val channelStates = state.recipeTickInput.state.channelStates
      val movesBySource = moves.foldLeft(Map.empty[String, Long]) { (acc, m) =>
        val owner = slotOwnerByView.lift(m.source).getOrElse("")
        if owner.isEmpty then acc else acc.updated(owner, acc.getOrElse(owner, 0L) + 1L)
      }.toVector

      val commits = committed.filter(e =>
        e.kind == DenseRecipeEvent.Completed || e.warehouseConsumed.nonEmpty || e.warehouseProduced.nonEmpty
      ).map { e =>
        SummaryAccumulator.CommitInfo(
          entityId = entityByDeviceIndex.lift(e.deviceIndex).getOrElse(""),
          recipeId = e.recipeId,
          completed = e.kind == DenseRecipeEvent.Completed,
          output = e.warehouseProduced.map(i => assembly.itemIds(i.itemIndex) -> i.amount),
          input = e.warehouseConsumed.map(i => assembly.itemIds(i.itemIndex) -> i.amount)
        )
      }

      val deviceInputs = config.devices.map { meta =>
        val rtIdx = deviceRuntimeIndexes(meta.index)
        val powerInfo = if rtIdx >= 0 then
          val devId = assembly.runtime.deviceOrder(rtIdx)
          assembly.powerByDevice.get(devId).map(_.status).getOrElse("")
        else ""
        val powered = applied.get(rtIdx) match
          case Some(on) if rtIdx >= 0 =>
            on || assembly.powerByDevice.get(assembly.runtime.deviceOrder(rtIdx)).forall(_.demand <= 0.0)
          case _ => powerInfo != DensePower.OutOfPowerRange
        val chs = if rtIdx >= 0 then channelsByRuntimeDevice.getOrElse(rtIdx, Vector.empty) else Vector.empty
        val hasChannel = chs.exists { ch =>
          snapshots.lift(ch.index).flatten.exists(_.recipeId.nonEmpty)
        }
        val running = chs.exists { ch =>
          snapshots.lift(ch.index).flatten.exists(_.isProgressing)
        }
        val waitingOutput = chs.exists { ch =>
          channelStates.lift(ch.index).exists(_.isWaitingOutput)
        }
        val slots =
          if meta.isTransport then Vector.empty
          else meta.storageSlotIndexes.map { viewIdx =>
            val cell = storage(assembly.slotStorage(viewIdx))
            SummaryAccumulator.SlotSnapshot(cell.item, cell.count, cell.reserved, assembly.ignoreStock.lift(viewIdx).getOrElse(false))
          }
        val ingredientSlots =
          if !meta.producer || meta.isTransport then Vector.empty
          else meta.ingredientSlotIndexes.map { viewIdx =>
            val cell = storage(assembly.slotStorage(viewIdx))
            SummaryAccumulator.SlotSnapshot(cell.item, cell.count, cell.reserved, assembly.ignoreStock.lift(viewIdx).getOrElse(false))
          }
        SummaryAccumulator.DeviceTickInput(
          powered = powered,
          hasChannel = hasChannel,
          running = running,
          waitingOutput = waitingOutput,
          slots = slots,
          ingredientSlots = ingredientSlots
        )
      }

      val whItems = assembly.itemIds.indices.toVector.flatMap { itemIdx =>
        val slot = assembly.warehouseSlots(itemIdx)
        val count = if slot >= 0 then storage(assembly.slotStorage(slot)).count else 0
        val infinite = slot >= 0 && assembly.ignoreStock.lift(slot).getOrElse(false)
        val lastChanged = stats.lastChangedTicks(itemIdx)
        if count > 0 || infinite || lastChanged > 0 then
          Some(SummaryAccumulator.WarehouseItemSnapshot(assembly.itemIds(itemIdx), count, infinite))
        else None
      }

      SummaryAccumulator.TickSnapshot(
        tick = tick,
        totalTransfersAdded = moves.size,
        movesBySourceEntity = movesBySource,
        commits = commits,
        devices = deviceInputs,
        warehouseItems = whItems
      )

    def loop(layout: DenseAdmissionLayout, tick: Int, state: DenseKernelState,
        stats: DenseWarehouseStats, counters: Vector[DenseAdmissionCounter], plots: Plots,
        moves: Vector[DenseMovement], powerState: Map[Int, Boolean],
        totalTransfers: Long, summary: SummaryAccumulator.State,
        committed: Vector[DenseRecipeEvent], purifiers: Vector[DensePurifier]): IO[(Long, SummaryAccumulator.State)] = IO.defer {
      val applied = scheduleByTick.get(tick).fold(powerState)(changes =>
        changes.foldLeft(powerState) { case (current, (index, hasPower)) =>
          if index >= 0 then current.updated(index, hasPower) else current
        })
      val overrides = applied.toVector
      val nextTotal = totalTransfers + moves.size
      for
        snapshots <- checked(DenseRecipeKernel.snapshots(state.recipeTickInput))
        tickSnap = makeSnapshot(tick, state, moves, snapshots, stats, committed, applied)
        nextSummary = summary.step(tickSnap)
        _ <- if tick % rate == 0 || tick == lastTick then onProgress(tick, lastTick, nextTotal) else IO.unit
        result <- if tick >= lastTick then IO.pure((nextTotal, nextSummary))
          else checked(stepOnce(assembly, layout, counters, tick + 1, state, plots, purifiers, overrides)).flatMap { step =>
            val events = step.result.recipe.events ++ step.manual
            val produced = events.flatMap(_.warehouseProduced).filter(_.amount > 0L).map(e => e.itemIndex -> e.amount)
            val consumed = events.flatMap(_.warehouseConsumed).filter(_.amount > 0L).map(e => e.itemIndex -> e.amount)
            val next = DenseWarehouseStats.commit(stats, tick + 1, produced, consumed, math.max(1, rate * 60))
            loop(layout, tick + 1, step.result.state, next, step.counters, step.plots,
              step.result.transport.moves, applied, nextTotal, nextSummary, events, step.purifiers)
          }
      yield result
    }

    for
      _ <- checked(Either.cond(seconds > 0 && seconds.toLong * rate < Int.MaxValue, (), "仿真拍数超出整数范围"))
      layout <- checked(DenseAdmission.compile(assembly.admission.rules))
      plots <- checked(DenseCultivation.compile(assembly, catalog))
      result <- loop(layout, 0, DenseKernelState.initial(assembly.transport, assembly.recipe),
        DenseWarehouseStats.initial(assembly.itemIds.size), layout.initialCounters, plots,
        Vector.empty, Map.empty, 0L, initialSummary, Vector.empty, assembly.purifiers)
    yield result
  }

  /** 把供电覆盖写进帧的 devices[entityId].powerStatus，供回放与详情展示。 */
  private def patchPowerStatus(
      assembly: DenseNativeRunAssembly.Assembly,
      frame: Json,
      overrides: Vector[(Int, Boolean)]
  ): Json =
    if overrides.isEmpty then frame
    else
      val devices = frame.hcursor.downField("devices").focus.flatMap(_.asObject)
        .getOrElse(io.circe.JsonObject.empty)
      val patched = overrides.foldLeft(devices) { case (acc, (index, hasPower)) =>
        val entityId = assembly.runtime.deviceOrder.applyOrElse(index, (_: Int) => "")
        if entityId.isEmpty || !acc.contains(entityId) then acc
        else
          val demand = assembly.powerByDevice.get(entityId).map(_.demand).getOrElse(0.0)
          val status =
            if hasPower then
              if demand <= 0 then "no-power-needed" else "in-power-range"
            else if demand <= 0 then "no-power-needed"
            else "out-of-power-range"
          val updatedDevice = acc(entityId).map(_.mapObject(fields =>
            fields.add("powerStatus", Json.fromString(status)))).getOrElse(Json.Null)
          acc.add(entityId, updatedDevice)
      }
      frame.mapObject(fields => fields.add("devices", Json.fromJsonObject(patched)))

  def fold[A](assembly: DenseNativeRunAssembly.Assembly, catalog: Json, seconds: Int, initial: A)(
      consume: (A, Json) => IO[A]
  ): IO[A] = fold(assembly, catalog, seconds, initial, Vector.empty)(consume)
