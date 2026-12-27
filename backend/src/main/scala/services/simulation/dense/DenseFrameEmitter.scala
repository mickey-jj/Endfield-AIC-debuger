package services.simulation.dense

import io.circe.{Json, JsonObject}

/**
 * 上游 BlueprintSimulationTickReport 的帧投影。
 *
 * 设备键使用实体 ID，虚拟库存设备不出现；槽位条目按设备节点与槽位视图顺序
 * 首次出现分组并按上游规则合并；通道只在存在配方快照或运行编号非零时出现。
 */
private[dense] final class DenseFrameEmitter(
    assembly: DenseNativeRunAssembly.Assembly
):

  private final case class SlotEntry(
      viewIndex: Int,
      groupIndex: Int,
      storageGroupId: String,
      slotId: String,
      viewRole: String
  )

  private final case class SlotItem(
      storageGroupId: String,
      slotId: String,
      viewRole: String,
      itemType: Option[String],
      count: Int,
      reserved: Int,
      ignoreStock: Boolean
  )

  private final case class DeviceFrame(
      entityId: String,
      deviceId: String,
      slots: Vector[SlotEntry],
      channels: Vector[DenseRecipeChannel],
      admissionPorts: Vector[(Int, DenseAdmissionCompiler.Port)]
  )

  private val ids = DensePresentationIds.build(
    assembly.topology,
    assembly.runtime
  )

  private val slotIndexByViewId: Map[String, Int] =
    assembly.runtime.slotOrder.zipWithIndex.toMap

  private val rate: Int = assembly.recipe.standardTickRate

  private val capacity: Int = math.max(1, rate * 60)

  private val itemIds: Vector[String] = assembly.itemIds

  private val shareCapCompiledSlotIds: Set[String] =
    assembly.topology.slotLinks
      .filter(_.definition.linkType.contains("share-cap"))
      .flatMap(link => Vector(link.sourceSlotId, link.targetSlotId))
      .toSet

  private val shareCapViewIds: Set[String] =
    assembly.runtime.splitLinks
      .filter(_.sharesCapacity)
      .flatMap(link => link.sourceSlotIds ++ link.targetSlotIds)
      .toSet

  private val channelsByDeviceId: Map[String, Vector[DenseRecipeChannel]] =
    assembly.recipe.channels.groupBy { channel =>
      assembly.runtime.deviceOrder(channel.deviceIndex)
    }

  private val admissionPortsByDeviceId
      : Map[String, Vector[(Int, DenseAdmissionCompiler.Port)]] =
    assembly.admission.ports.zipWithIndex
      .groupMap { case (port, _) => port.deviceId }
      { case (port, index) => (index, port) }

  private val indexes = assembly.runtime.deviceOrder.zipWithIndex.toMap
  private val loads = assembly.powerByDevice.toVector.collect {
    case (id, power) if power.status == DensePower.InPowerRange => indexes(id) -> power.demand
  }

  private val devices: Vector[DeviceFrame] =
    assembly.topology.deviceOrder
      .flatMap(assembly.topology.devices.get)
      .filter(_.sourceEntityId.nonEmpty)
      .map { device =>
        val nodes = assembly.runtime.nodeIdsByDeviceId
          .getOrElse(device.id, Vector.empty)
          .flatMap(assembly.runtime.nodes.get)

        val entries = nodes.flatMap { node =>
          node.slotIds.flatMap(assembly.runtime.slots.get).map(view => (node, view))
        }

        val (_, slots) = entries.foldLeft(
          (Map.empty[String, Int], Vector.empty[SlotEntry])
        ) { case ((groups, acc), (node, view)) =>
          val compiledId = view.compiledSlotId.getOrElse(view.id)
          val isShareCap =
            shareCapViewIds.contains(view.id) ||
              shareCapCompiledSlotIds.contains(compiledId)
          val storageGroupId =
            if view.sourceStorageSlotGroupId.isEmpty then "synthetic"
            else view.sourceStorageSlotGroupId
          val slotId = view.sourceSlotId
          val key =
            if isShareCap then view.id else s"$storageGroupId:$slotId"

          val (groupIndex, nextGroups) = groups.get(key) match
            case Some(index) => (index, groups)
            case None        => (groups.size, groups.updated(key, groups.size))

          val viewRole =
            if isShareCap then node.viewRole else "single-view"

          val entry = SlotEntry(
            viewIndex = slotIndexByViewId(view.id),
            groupIndex = groupIndex,
            storageGroupId = storageGroupId,
            slotId = slotId,
            viewRole = viewRole
          )

          (nextGroups, acc :+ entry)
        }

        DeviceFrame(
          entityId = device.sourceEntityId,
          deviceId = device.id,
          slots = slots,
          channels = channelsByDeviceId.getOrElse(device.id, Vector.empty),
          admissionPorts =
            admissionPortsByDeviceId.getOrElse(device.id, Vector.empty)
        )
      }

  private def seconds(ticks: Int): Json =
    number(ticks.toDouble / rate.toDouble)

  private def number(value: Double): Json =
    if value.isValidInt then Json.fromInt(value.toInt) else Json.fromDoubleOrNull(value)

  private def slotItems(
      device: DeviceFrame,
      storage: Vector[DenseStorage]
  ): Vector[SlotItem] =
    val (items, _) = device.slots.foldLeft(
      (Vector.empty[SlotItem], Map.empty[Int, Int])
    ) { case ((acc, positions), entry) =>
      val cell = storage(assembly.slotStorage(entry.viewIndex))
      val itemType =
        if cell.item >= 0 then Some(itemIds(cell.item)) else None
      val count = math.max(0, cell.count)
      val reserved = math.max(0, cell.reserved)
      val ignoreStock =
        assembly.ignoreStock.lift(entry.viewIndex).getOrElse(false)

      positions.get(entry.groupIndex) match
        case None =>
          val item = SlotItem(
            storageGroupId = entry.storageGroupId,
            slotId = entry.slotId,
            viewRole = entry.viewRole,
            itemType = itemType,
            count = count,
            reserved = reserved,
            ignoreStock = ignoreStock
          )

          (acc :+ item, positions.updated(entry.groupIndex, acc.size))

        case Some(position) =>
          val existing = acc(position)
          val merged = existing.copy(
            storageGroupId = entry.storageGroupId,
            slotId = entry.slotId,
            viewRole = entry.viewRole,
            itemType = existing.itemType.orElse(itemType),
            count = math.max(existing.count, count),
            reserved = math.max(existing.reserved, reserved),
            ignoreStock = existing.ignoreStock || ignoreStock
          )

          (acc.updated(position, merged), positions)
    }

    items

  private def slotItemJson(item: SlotItem): Json =
    Json.obj(
      "storageGroupId" -> Json.fromString(item.storageGroupId),
      "slotId" -> Json.fromString(item.slotId),
      "viewRole" -> Json.fromString(item.viewRole),
      "itemType" -> item.itemType.fold(Json.Null)(Json.fromString),
      "count" -> Json.fromInt(item.count),
      "reserved" -> Json.fromInt(item.reserved),
      "ignoreStock" -> Json.fromBoolean(item.ignoreStock)
    )

  private def channelRecipesJson(
      device: DeviceFrame,
      channelStates: Vector[DenseRecipeChannelState],
      snapshots: Vector[Option[DenseRecipeSnapshot]]
  ): Json =
    Json.fromFields(device.channels.flatMap { channel =>
      val snapshot = snapshots.lift(channel.index).flatten
      val runId = channelStates.lift(channel.index).map(_.runId).getOrElse(0L)

      if snapshot.isEmpty && runId == 0L then None
      else
        val value = snapshot match
          case None => Json.Null

          case Some(current) =>
            Json.obj(
              "channelId" -> Json.fromString(channel.channelId),
              "recipeId" -> Json.fromString(current.recipeId),
              "progressSeconds" -> seconds(current.progressTicks),
              "desiredSeconds" -> seconds(current.durationTicks),
              "isProgressing" -> Json.fromBoolean(current.isProgressing),
              "state" -> Json.fromString(current.state)
            )

        Some(channel.channelId -> value)
    })

  private def admissionCountersJson(
      device: DeviceFrame,
      tickNumber: Int,
      counters: Vector[DenseAdmissionCounter]
  ): Json =
    val cutoff = tickNumber - rate * 60

    Json.fromFields(device.admissionPorts.map { case (index, port) =>
      val counter = counters.lift(index).getOrElse(DenseAdmissionCounter.empty)
      val oneMinuteCount = counter.movedTicks.count(_.toLong > cutoff.toLong)

      s"${port.portGroupId}:${port.portDefinitionId}" -> Json.obj(
        "portGroupId" -> Json.fromString(port.portGroupId),
        "portId" -> Json.fromString(port.portDefinitionId),
        "itemType" -> port.itemId.fold(Json.Null)(Json.fromString),
        "limit" -> port.limit.fold(Json.Null)(Json.fromInt),
        "count" -> Json.fromInt(counter.count),
        "perMinuteLimit" -> port.perMinuteLimit.fold(Json.Null)(Json.fromInt),
        "rateWindowCount" -> Json.fromInt(counter.windowCount),
        "oneMinuteCount" -> Json.fromInt(oneMinuteCount)
      )
    })

  private def deviceJson(
      device: DeviceFrame,
      tickNumber: Int,
      state: DenseKernelState,
      snapshots: Vector[Option[DenseRecipeSnapshot]],
      counters: Vector[DenseAdmissionCounter], cuts: Set[Int]
  ): Json =
    val storage = state.transport.storage
    val channelStates = state.recipeTickInput.state.channelStates
    val supply = assembly.powerByDevice.get(device.deviceId)
    val cut = supply.exists(_.status == DensePower.InPowerRange) &&
      !state.recipeTickInput.signals.devices(indexes(device.deviceId)).hasPower

    val snapshot = Json.obj(
      "slotItems" -> Json.fromValues(
        slotItems(device, storage).map(slotItemJson)
      ),
      "channelRecipes" -> channelRecipesJson(device, channelStates, snapshots),
      "admissionCounters" -> admissionCountersJson(
        device,
        tickNumber,
        counters
      ),
      "powerStatus" -> supply.fold(Json.Null)(power =>
        Json.fromString(if cut then DensePower.OutOfPowerRange else power.status))
    )
    if cut then snapshot.mapObject(_.add(
      if cuts(indexes(device.deviceId)) then "scheduledPowerCut" else "gridBlackout", Json.True))
    else snapshot

  private def transferJson(movement: DenseMovement): Json =
    Json.obj(
      "edgeId" -> Json.fromString(ids.edges(movement.edge)),
      "sourceSlotId" -> Json.fromString(ids.slots(movement.source)),
      "targetSlotId" -> Json.fromString(ids.slots(movement.target)),
      "itemType" -> Json.fromString(itemIds(movement.item)),
      "amount" -> Json.fromInt(1)
    )

  private def warehouseJson(
      tickNumber: Int,
      storage: Vector[DenseStorage],
      stats: DenseWarehouseStats
  ): Json =
    val ready = tickNumber >= capacity

    val items = itemIds.indices.toVector.flatMap { item =>
      val slot = assembly.warehouseSlots(item)
      val count =
        if slot >= 0 then storage(assembly.slotStorage(slot)).count else 0
      val infinite =
        slot >= 0 && assembly.ignoreStock.lift(slot).getOrElse(false)
      val lastChanged = stats.lastChangedTicks(item)

      if count > 0 || infinite || lastChanged > 0 then
        Some(
          itemIds(item) -> Json.obj(
            "producedPerMinute" ->
              (if ready then Json.fromLong(stats.producedTotals(item))
               else Json.fromInt(0)),
            "consumedPerMinute" ->
              (if ready then Json.fromLong(stats.consumedTotals(item))
               else Json.fromInt(0)),
            "warehouseCount" -> Json.fromInt(count),
            "lastChangedTick" -> Json.fromInt(lastChanged),
            "infinite" -> Json.fromBoolean(infinite)
          )
        )
      else None
    }

    Json.obj(
      "items" -> Json.fromFields(items),
      "statsWindowReady" -> Json.fromBoolean(ready)
    )

  def frame(
      tickNumber: Int,
      state: DenseKernelState,
      moves: Vector[DenseMovement],
      snapshots: Vector[Option[DenseRecipeSnapshot]],
      stats: DenseWarehouseStats,
      counters: Vector[DenseAdmissionCounter],
      plots: DenseCultivation.Plots = Vector.empty, cuts: Set[Int] = Set.empty
  ): Json =
    val extra = plots.map(p => p.device.id -> p.fields).toMap
    Json.obj(
      "tickNumber" -> Json.fromInt(tickNumber),
      "elapsedSimulationSeconds" -> seconds(tickNumber),
      "status" -> Json.fromString(
        if tickNumber == 0 then "initial" else "running"
      ),
      "totalPowerDemand" -> number(loads.foldLeft(0.0) { case (sum, (index, demand)) =>
        if state.recipeTickInput.signals.devices(index).hasPower then sum + demand else sum
      }),
      "transferCount" -> Json.fromInt(moves.size),
      "diagnosticCount" -> Json.fromInt(0),
      "transfers" -> Json.fromValues(moves.map(transferJson)),
      "diagnostics" -> Json.fromValues(Vector.empty[Json]),
      "devices" -> Json.fromFields(
        devices.map(device =>
          device.entityId ->
            extra.get(device.deviceId).fold(deviceJson(device, tickNumber, state, snapshots, counters, cuts)) { fields =>
              deviceJson(device, tickNumber, state, snapshots, counters, cuts).mapObject(obj =>
                fields.foldLeft(obj) { case (current, (key, value)) => current.add(key, value) })
            }
        )
      ),
      "warehouseStats" -> warehouseJson(
        tickNumber,
        state.transport.storage,
        stats
      )
    )
