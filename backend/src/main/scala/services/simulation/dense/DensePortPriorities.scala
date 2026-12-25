package services.simulation.dense

/**
 * 移植所附 resolveDefaultPortPriorityGroups 和
 * applyDefaultPortPriorities 的直接邻居及放置顺序规则。
 *
 * 只在物理连接生成以后处理默认优先级。
 * 不创建调度器，不执行轮询，不读取运行状态。
 */
private[dense] object DensePortPriorities:
  private final case class PortKey(groupId: String, portId: String)

  private final case class Neighbor(
      key: PortKey,
      neighborDefinitionId: String,
      neighborPlacementOrder: Int
  )

  private def inputSplitter(
      definitionId: String,
      rules: DenseCatalogRules
  ): Option[String] =
    if definitionId == "storager_1" ||
        rules.beltConvergerId.contains(definitionId)
    then rules.beltSplitterId
    else if definitionId == "udpipe_loader_2" ||
        rules.pipeConvergerId.contains(definitionId)
    then rules.pipeSplitterId
    else None

  private def outputConverger(
      definitionId: String,
      rules: DenseCatalogRules
  ): Option[String] =
    definitionId match
      case "storager_1"       => rules.beltConvergerId
      case "udpipe_unloader_2" => rules.pipeConvergerId
      case _                  => None

  private def neighborIndex(
      placed: Vector[DensePlacement.Placed],
      connections: Vector[CompiledSimulationPhysicalConnection]
  ): Map[String, Vector[Neighbor]] =
    val devices = placed.map(item => item.device.id -> item.device).toMap
    val ports = placed.flatMap(_.ports).map(port => port.id -> port).toMap

    val facts = connections.flatMap { connection =>
      val pair = for
        source <- ports.get(connection.sourcePortId)
        target <- ports.get(connection.targetPortId)
        sourceDevice <- devices.get(source.deviceId)
        targetDevice <- devices.get(target.deviceId)
      yield Vector(
        source.deviceId -> Neighbor(
          PortKey(source.portGroupId, source.portDefinitionId),
          targetDevice.definitionId,
          targetDevice.placementOrder
        ),
        target.deviceId -> Neighbor(
          PortKey(target.portGroupId, target.portDefinitionId),
          sourceDevice.definitionId,
          sourceDevice.placementOrder
        )
      )

      pair.getOrElse(Vector.empty[(String, Neighbor)])
    }

    facts.groupMap(_._1)(_._2)

  private def declaredKeys(
      definition: EntityDefinition,
      direction: PortDirection
  ): Vector[PortKey] =
    definition.portGroups
      .filter(_.direction == direction)
      .flatMap(group => group.ports.map(port => PortKey(group.id, port.id)))

  private def defaults(
      definition: EntityDefinition,
      neighbors: Vector[Neighbor],
      rules: DenseCatalogRules
  ): Map[PortKey, Int] =
    val inputs = declaredKeys(definition, PortDirection.Input)
    val inputSet = inputs.toSet
    val upstream = neighbors.filter(fact => inputSet.contains(fact.key))

    val inputDefaults = inputSplitter(definition.id, rules) match
      case None =>
        Map.empty[PortKey, Int]

      case Some(splitterId) =>
        val splitterKeys = upstream
          .filter(_.neighborDefinitionId == splitterId)
          .map(_.key)
          .toSet

        if splitterKeys.isEmpty then Map.empty[PortKey, Int]
        else
          val latest = upstream.reduceOption { (current, candidate) =>
            if candidate.neighborPlacementOrder > current.neighborPlacementOrder then
              candidate
            else current
          }

          val splitterPriority =
            if latest.exists(_.neighborDefinitionId == splitterId) then 9
            else 1

          inputs.map { key =>
            val priority =
              if splitterKeys.contains(key) then splitterPriority
              else 10 - splitterPriority

            key -> priority
          }.toMap

    val outputDefaults = outputConverger(definition.id, rules) match
      case None =>
        Map.empty[PortKey, Int]

      case Some(convergerId) =>
        val convergerKeys = neighbors
          .filter(_.neighborDefinitionId == convergerId)
          .map(_.key)
          .toSet

        declaredKeys(definition, PortDirection.Output)
          .filter(convergerKeys.contains)
          .map(key => key -> 9)
          .toMap

    inputDefaults ++ outputDefaults

  def applyDefaults(
      placed: Vector[DensePlacement.Placed],
      connections: Vector[CompiledSimulationPhysicalConnection],
      rules: DenseCatalogRules
  ): Vector[DensePlacement.Placed] =
    val neighbors = neighborIndex(placed, connections)

    placed.map { item =>
      val customEnabled = item.entity.config(rules.customPriorityConfigKey)
        .flatMap(_.asBoolean)
        .contains(true)

      if customEnabled then item
      else
        val priorities = defaults(
          item.definition,
          neighbors.getOrElse(item.device.id, Vector.empty[Neighbor]),
          rules
        )

        val updatedPorts = item.ports.map { port =>
          val key = PortKey(port.portGroupId, port.portDefinitionId)

          if port.explicitPriority then port
          else
            priorities.get(key) match
              case Some(priority) => port.copy(priorityGroup = priority)
              case None           => port
        }

        item.copy(
          device = item.device.copy(
            routing = DensePlacement.routingFor(updatedPorts)
          ),
          ports = updatedPorts
        )
    }
