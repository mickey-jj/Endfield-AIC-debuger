package services.simulation.dense

import scala.collection.immutable.VectorMap

private[dense] object DensePlacement:
  final case class Placed(
      device: CompiledSimulationDevice,
      entity: WorldEntity,
      definition: EntityDefinition,
      storageGroups: Vector[CompiledStorageSlotGroup],
      slots: Vector[CompiledStorageSlot],
      ports: Vector[CompiledSimulationPort],
      transportCells: Vector[CompiledTransportCell]
  )

  def routingFor(
      ports: Vector[CompiledSimulationPort]
  ): Map[String, CompiledPortRouting] =
    VectorMap.from(ports.map(port => port.routingKey -> port.routing))

  /**
   * 保留原有物理设备编译接口。
   * 地区仓由 DenseTopologyCompiler 在确认基地合法后统一提供。
   */
  def compile(
      entityId: String,
      placementOrder: Int,
      entity: WorldEntity,
      definition: EntityDefinition,
      rules: DenseCatalogRules
  ): Either[String, Placed] =
    compile(
      entityId,
      placementOrder,
      entity,
      definition,
      rules,
      None
    )

  /**
   * 在存储规划之前应用地区仓的槽位声明。
   * 物理端口、占地、运输格及优先级仍使用原有编译流程。
   */
  def compile(
      entityId: String,
      placementOrder: Int,
      entity: WorldEntity,
      definition: EntityDefinition,
      rules: DenseCatalogRules,
      rebuildingDepot: Option[DenseRebuildingDepot.Inventory]
  ): Either[String, Placed] =
    val deviceId = DenseIds.device(entityId)
    val footprint = definition.footprint.rotated(entity.rotation)

    for
      _ <- Either.cond(
        footprint.fitsAt(entity.position),
        (),
        s"实体 $entityId 的占地或相邻坐标越界"
      )

      configured <- DenseConfig.effectiveDefinition(
        entityId,
        entity,
        definition
      )

      effective <- rebuildingDepot match
        case Some(depot)
            if DenseRebuildingDepot.isSupplyPort(definition.id) =>
          DenseRebuildingDepot.configureSupplyPort(
            entityId,
            definition,
            configured,
            depot
          )

        case _ =>
          Right(configured)

      prioritized = DenseConfig.applyPortPriorityGroupConfig(
        effective,
        entity.config
      )

      storagePlan <- DenseTopologyStorage.plan(prioritized)

      ports <- DenseGeometry.compilePorts(
        deviceId,
        entity,
        prioritized,
        storagePlan,
        rules
      )

      _ <- DenseValidation.unique(
        ports.map(_.id),
        s"实体 $entityId 的编译端口"
      )

      declaredSlots = DenseTopologyStorage.compileSlots(
        deviceId,
        storagePlan
      )

      cheat = DenseCheatSource.compile(
        entity,
        prioritized,
        declaredSlots
      )

      slots = cheat.slots

      groups = DenseTopologyStorage.compileGroups(
        deviceId,
        storagePlan,
        ports
      )

      device = CompiledSimulationDevice(
        id = deviceId,
        sourceEntityId = entityId,
        definitionId = definition.id,
        placementOrder = placementOrder,
        position = entity.position,
        rotation = entity.rotation,
        footprint = footprint,
        tags = prioritized.tags,
        occupiedCells = footprint.cellsAt(entity.position),
        storageSlotGroupIds = groups.map(_.id),
        portIds = ports.map(_.id),
        routing = routingFor(ports),
        isTransport = rules.isTransport(prioritized),
        cheatSource = cheat.source
      )

      transport = DenseGeometry.transportCells(device, ports)
    yield Placed(
      device,
      entity,
      prioritized,
      groups,
      slots,
      ports,
      transport
    )

