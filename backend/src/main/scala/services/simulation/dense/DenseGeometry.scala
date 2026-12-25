package services.simulation.dense

import scala.collection.immutable.VectorMap

object DenseGeometry:
  private final case class Contact(
      inside: GridPoint,
      outside: GridPoint,
      isPipe: Boolean
  )

  def rotatedFootprint(
      footprint: GridRectSize,
      rotation: GridRotation
  ): GridRectSize =
    footprint.rotated(rotation)

  def rotatedLocalCell(
      footprint: GridRectSize,
      cell: GridPoint,
      rotation: GridRotation
  ): Either[String, GridPoint] =
    Either.cond(
      footprint.isValid && footprint.contains(cell),
      footprint.rotateCell(cell, rotation),
      s"局部坐标 ${cell.key} 不在占地 ${footprint.width}×${footprint.height} 内"
    )

  def worldCell(
      position: GridPoint,
      footprint: GridRectSize,
      cell: GridPoint,
      rotation: GridRotation
  ): Either[String, GridPoint] =
    for
      _ <- Either.cond(
        footprint.rotated(rotation).fitsAt(position),
        (),
        s"占地或相邻格坐标越界 ${position.key}"
      )
      rotated <- rotatedLocalCell(footprint, cell, rotation)
    yield GridPoint(position.x + rotated.x, position.y + rotated.y)

  def outwardEdge(
      edge: GridEdge,
      direction: PortDirection,
      rotation: GridRotation,
      inputEdgeFollowsFlow: Boolean
  ): GridEdge =
    val rotated = rotation.rotate(edge)
    if direction == PortDirection.Input && inputEdgeFollowsFlow then
      rotated.opposite
    else rotated

  private[dense] def compilePorts(
      deviceId: String,
      entity: WorldEntity,
      definition: EntityDefinition,
      plan: DenseTopologyStorage.GroupPlan,
      rules: DenseCatalogRules
  ): Either[String, Vector[CompiledSimulationPort]] =
    val declarations = definition.portGroups.zipWithIndex.flatMap {
      case (group, groupIndex) =>
        group.ports.zipWithIndex.flatMap { case (port, portIndex) =>
          group.direction.expanded.map { direction =>
            (group, groupIndex, port, portIndex, direction)
          }
        }
    }

    DenseValidation.traverse(declarations) {
      case (group, groupIndex, port, portIndex, direction) =>
        val local = port.localCell
        val edge = outwardEdge(
          port.edge,
          direction,
          entity.rotation,
          rules.inputEdgeFollowsFlow
        )

        val flowEdge =
          if direction == PortDirection.Output then edge
          else edge.opposite

        val bindingKey = (group.id, direction)
        val explicitPriority = DenseConfig.hasFlatPortField(
          entity.config,
          groupIndex,
          portIndex,
          "priorityGroup"
        )

        for
          rotated <- rotatedLocalCell(
            definition.footprint,
            local,
            entity.rotation
          )
          cell <- worldCell(
            entity.position,
            definition.footprint,
            local,
            entity.rotation
          )
          bound <- plan.bindings.get(bindingKey).toRight(
            s"实体 $deviceId 端口 ${group.id}.${port.id} 缺少存储绑定"
          )
        yield CompiledSimulationPort(
          id = DenseIds.port(deviceId, group.id, port.id, direction),
          deviceId = deviceId,
          portGroupId = group.id,
          portDefinitionId = port.id,
          direction = direction,
          kind = group.kind,
          isPipe = group.isPipe,
          localCell = local,
          rotatedLocalCell = rotated,
          cell = cell,
          edge = edge,
          flowEdge = flowEdge,
          neighborCell = cell.adjacent(edge),
          storageSlotGroupIds = bound.map(id => DenseIds.storageGroup(deviceId, id)),
          acceptRule = port.acceptRule,
          admissionRule = port.admissionRule,
          priorityGroup = port.priorityGroup,
          roundRobinSeed = port.roundRobinSeed,
          explicitPriority = explicitPriority
        )
    }

  /**
   * 两端必须位于相邻格、外侧边相反、流向一致、物理介质相同。
   * kind 和 acceptRule 不作为物理连接存在性的过滤条件。
   */
  def canConnect(
      source: CompiledSimulationPort,
      target: CompiledSimulationPort
  ): Boolean =
    source.deviceId != target.deviceId &&
      source.direction == PortDirection.Output &&
      target.direction == PortDirection.Input &&
      source.isPipe == target.isPipe &&
      source.edge.opposite == target.edge &&
      source.flowEdge == target.flowEdge &&
      source.neighborCell == target.cell &&
      target.neighborCell == source.cell

  /**
   * 按端口内侧格、外侧格和物理介质索引输入端口，
   * 使用源端口反向的内外侧格坐标查找目标端口。
   * 输出顺序由源端口声明顺序及目标端口声明顺序共同决定。
   *
   * generalLogistics 为通用物流设备实例 ID 集合。
   * 给定集合时，至少一端必须属于物流族，两个普通设备不能直接连通。
   * None 保留原有几何连接行为，Some(Set.empty) 禁止所有直接连接。
   */
  def physicalConnections(
      ports: Vector[CompiledSimulationPort],
      generalLogistics: Option[Set[String]] = None
  ): Vector[CompiledSimulationPhysicalConnection] =
    val inputs = ports
      .filter(_.direction == PortDirection.Input)
      .groupBy(port => Contact(port.cell, port.neighborCell, port.isPipe))

    ports.filter(_.direction == PortDirection.Output).flatMap { source =>
      val key = Contact(source.neighborCell, source.cell, source.isPipe)

      inputs.getOrElse(key, Vector.empty[CompiledSimulationPort])
        .filter { target =>
          canConnect(source, target) &&
            generalLogistics.forall { deviceIds =>
              deviceIds.contains(source.deviceId) ||
                deviceIds.contains(target.deviceId)
            }
        }
        .map { target =>
          CompiledSimulationPhysicalConnection(
            id = DenseIds.connection(source.id, target.id),
            sourceDeviceId = source.deviceId,
            targetDeviceId = target.deviceId,
            sourcePortId = source.id,
            targetPortId = target.id,
            sourceCell = source.cell,
            targetCell = target.cell,
            direction = source.flowEdge,
            isPipe = source.isPipe,
            acceptRules = Vector(source.acceptRule, target.acceptRule)
          )
        }
    }

  def occupancy(
      devices: Vector[CompiledSimulationDevice]
  ): Map[String, CompiledOccupiedCell] =
    val entries = devices.flatMap { device =>
      device.occupiedCells.map(point => point -> device.id)
    }

    val grouped = entries.groupMap(_._1)(_._2)
    val points = entries.map(_._1).distinct

    VectorMap.from(
      points.map { point =>
        point.key -> CompiledOccupiedCell(
          point,
          grouped.getOrElse(point, Vector.empty[String])
        )
      }
    )

  def transportCells(
      device: CompiledSimulationDevice,
      ports: Vector[CompiledSimulationPort]
  ): Vector[CompiledTransportCell] =
    if !device.isTransport then Vector.empty
    else
      val byCell = ports.groupBy(_.cell)
      val deviceMedia = ports.map(_.isPipe).distinct

      device.occupiedCells.flatMap { position =>
        val localPorts = byCell.getOrElse(position, Vector.empty[CompiledSimulationPort])
        val localMedia = localPorts.map(_.isPipe).distinct

        val media =
          if localMedia.nonEmpty then localMedia
          else deviceMedia

        media.map { isPipe =>
          val matching = localPorts.filter(_.isPipe == isPipe)

          CompiledTransportCell(
            id = DenseIds.transportCell(device.id, position, isPipe),
            deviceId = device.id,
            definitionId = device.definitionId,
            position = position,
            isPipe = isPipe,
            inputPortIds = matching
              .filter(_.direction == PortDirection.Input)
              .map(_.id),
            outputPortIds = matching
              .filter(_.direction == PortDirection.Output)
              .map(_.id),
            storageSlotGroupIds = matching.flatMap(_.storageSlotGroupIds).distinct
          )
        }
      }
