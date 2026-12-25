package services.simulation.dense

/**
 * 按设备及存储组原始声明顺序展开运行视图。
 *
 * 不遍历 Map 来决定节点、槽位或端口绑定顺序。
 * 不根据物理连接是否存在决定存储组是否拆分。
 */
private[dense] object DenseStorageViewCompiler:

  final case class Result(
      nodes: Vector[DenseCompiledNode],
      slots: Vector[DenseCompiledSlotView],
      splitLinks: Vector[DenseCompiledViewLink],
      bindings: Map[String, DenseStorageGroupNodeBinding],
      boundNodeIdsByPortId: Map[String, Vector[String]]
  )

  private final case class GroupExpansion(
      groupId: String,
      nodes: Vector[DenseCompiledNode],
      slots: Vector[DenseCompiledSlotView],
      splitLinks: Vector[DenseCompiledViewLink],
      binding: DenseStorageGroupNodeBinding
  )

  private final case class PortBindings(
      groupIdsByPortId: Map[String, Vector[String]],
      inputPortIdsByGroupId: Map[String, Vector[String]],
      outputPortIdsByGroupId: Map[String, Vector[String]]
  ):

    def inputs(groupId: String): Vector[String] =
      inputPortIdsByGroupId.getOrElse(groupId, Vector.empty)

    def outputs(groupId: String): Vector[String] =
      outputPortIdsByGroupId.getOrElse(groupId, Vector.empty)

  def compile(topology: DenseTopology): Result =
    val orderedGroups =
      topology.storageSlotGroupOrder.flatMap(topology.storageSlotGroups.get)

    val groupsByDeviceId =
      orderedGroups.groupMap(_.deviceId)(group => group)

    val orderedPorts =
      topology.portOrder.flatMap(topology.ports.get)

    val portBindings =
      compilePortBindings(orderedGroups, orderedPorts)

    val expansions =
      topology.deviceOrder.flatMap { deviceId =>
        topology.devices.get(deviceId).toVector.flatMap { device =>
          val groups =
            groupsByDeviceId.getOrElse(device.id, Vector.empty)

          compileDevice(
            topology = topology,
            groups = groups,
            portBindings = portBindings
          )
        }
      }

    val bindings =
      expansions.map(expansion => expansion.groupId -> expansion.binding).toMap

    val boundNodeIdsByPortId =
      orderedPorts.map { port =>
        val groupIds =
          portBindings.groupIdsByPortId.getOrElse(port.id, Vector.empty)

        val nodeIds =
          groupIds.flatMap { groupId =>
            bindings.get(groupId).toVector.flatMap { binding =>
              if portBindings.inputs(groupId).contains(port.id) then
                binding.inputNodeIds
              else if portBindings.outputs(groupId).contains(port.id) then
                binding.outputNodeIds
              else
                Vector.empty
            }
          }

        port.id -> nodeIds
      }.toMap

    Result(
      nodes = expansions.flatMap(_.nodes),
      slots = expansions.flatMap(_.slots),
      splitLinks = expansions.flatMap(_.splitLinks),
      bindings = bindings,
      boundNodeIdsByPortId = boundNodeIdsByPortId
    )

  /**
   * 优先使用端口自身记录的存储组顺序。
   *
   * 组侧反向索引允许已编译的 synthetic 组绑定到原本没有显式
   * storageSlotGroupIds 的端口。只有当前拓扑实际存在的组可以参与。
   */
  private def compilePortBindings(
      groups: Vector[CompiledStorageSlotGroup],
      ports: Vector[CompiledSimulationPort]
  ): PortBindings =
    val groupsById =
      groups.map(group => group.id -> group).toMap

    val inputGroupsByPortId =
      groups
        .flatMap { group =>
          group.inputPortIds.map(portId => portId -> group.id)
        }
        .groupMap(_._1)(_._2)

    val outputGroupsByPortId =
      groups
        .flatMap { group =>
          group.outputPortIds.map(portId => portId -> group.id)
        }
        .groupMap(_._1)(_._2)

    val associations =
      ports.map { port =>
        val reverseInput =
          inputGroupsByPortId.getOrElse(port.id, Vector.empty)

        val reverseOutput =
          outputGroupsByPortId.getOrElse(port.id, Vector.empty)

        val reverseGroups =
          (reverseInput ++ reverseOutput).distinct

        val declaredGroups =
          if port.storageSlotGroupIds.nonEmpty then
            port.storageSlotGroupIds
          else
            reverseGroups

        val groupIds =
          declaredGroups.filter { groupId =>
            groupsById.get(groupId).exists(_.deviceId == port.deviceId)
          }

        val inputGroupIds =
          groupIds.filter { groupId =>
            reverseInput.contains(groupId) ||
              (
                !reverseOutput.contains(groupId) &&
                  port.direction.wireName == "input"
              )
          }

        val outputGroupIds =
          groupIds.filter { groupId =>
            reverseOutput.contains(groupId) ||
              (
                !reverseInput.contains(groupId) &&
                  port.direction.wireName == "output"
              )
          }

        (port.id, groupIds, inputGroupIds, outputGroupIds)
      }

    val groupIdsByPortId =
      associations.map { case (portId, groupIds, _, _) =>
        portId -> groupIds
      }.toMap

    val inputPortIdsByGroupId =
      associations
        .flatMap { case (portId, _, inputGroupIds, _) =>
          inputGroupIds.map(groupId => groupId -> portId)
        }
        .groupMap(_._1)(_._2)

    val outputPortIdsByGroupId =
      associations
        .flatMap { case (portId, _, _, outputGroupIds) =>
          outputGroupIds.map(groupId => groupId -> portId)
        }
        .groupMap(_._1)(_._2)

    PortBindings(
      groupIdsByPortId = groupIdsByPortId,
      inputPortIdsByGroupId = inputPortIdsByGroupId,
      outputPortIdsByGroupId = outputPortIdsByGroupId
    )

  private def compileDevice(
      topology: DenseTopology,
      groups: Vector[CompiledStorageSlotGroup],
      portBindings: PortBindings
  ): Vector[GroupExpansion] =
    val ordinaryGroups = groups.filterNot(_.synthetic)
    val syntheticGroups = groups.filter(_.synthetic)

    val ordinaryExpansions =
      ordinaryGroups.zipWithIndex.map { case (group, groupOrder) =>
        compileStorageNodeSet(
          topology = topology,
          group = group,
          groupOrder = groupOrder.toDouble,
          inputPortIds = portBindings.inputs(group.id),
          outputPortIds = portBindings.outputs(group.id)
        )
      }

    val ordinaryNodeCount =
      ordinaryExpansions.map(_.nodes.size).sum

    // 上游 compileSyntheticNodesForUnboundPorts 先添加输入，再添加输出。
    // 同一方向内部维持原存储组声明顺序。
    val (syntheticInputs, remainingSynthetic) =
      syntheticGroups.partition { group =>
        group.definitionId == "synthetic-input" ||
          (
            group.definitionId != "synthetic-output" &&
              portBindings.inputs(group.id).nonEmpty
          )
      }

    val orderedSynthetic =
      syntheticInputs ++ remainingSynthetic

    val syntheticExpansions =
      orderedSynthetic.zipWithIndex.map { case (group, index) =>
        addSyntheticNode(
          topology = topology,
          group = group,
          groupOrder = (ordinaryNodeCount + index).toDouble,
          inputPortIds = portBindings.inputs(group.id),
          outputPortIds = portBindings.outputs(group.id)
        )
      }

    ordinaryExpansions ++ syntheticExpansions

  private def compileStorageNodeSet(
      topology: DenseTopology,
      group: CompiledStorageSlotGroup,
      groupOrder: Double,
      inputPortIds: Vector[String],
      outputPortIds: Vector[String]
  ): GroupExpansion =
    val hasInputBinding = inputPortIds.nonEmpty
    val hasOutputBinding = outputPortIds.nonEmpty

    val baseNodeId =
      DenseRuntimeIds.node(group.deviceId, group.definitionId)

    val sourceSlots =
      group.slotIds.flatMap(topology.slots.get)

    if hasInputBinding && hasOutputBinding then
      val inputNodeId = DenseRuntimeIds.inputNode(baseNodeId)
      val outputNodeId = DenseRuntimeIds.outputNode(baseNodeId)

      val slotPairs =
        sourceSlots.map { sourceSlot =>
          val inputSlot =
            compileSlotView(
              topology = topology,
              group = group,
              sourceSlot = sourceSlot,
              nodeId = inputNodeId,
              suffix = ".in-view",
              inheritInitialState = false
            )

          val outputSlot =
            compileSlotView(
              topology = topology,
              group = group,
              sourceSlot = sourceSlot,
              nodeId = outputNodeId,
              suffix = ".out-view",
              inheritInitialState = true
            )

          inputSlot -> outputSlot
        }

      val inputSlotIds = slotPairs.map(_._1.id)
      val outputSlotIds = slotPairs.map(_._2.id)

      // 上游 compiledSlots.push(inputSlot, outputSlot) 按原槽位交替写入。
      val orderedSlots =
        slotPairs.flatMap { case (inputSlot, outputSlot) =>
          Vector(inputSlot, outputSlot)
        }

      val inputNode =
        createCompiledNode(
          group = group,
          nodeId = inputNodeId,
          slotIds = inputSlotIds,
          groupOrder = groupOrder,
          viewRole = DenseNodeView.Input,
          viewKind = DenseNodeView.Input,
          inputPortIds = inputPortIds,
          outputPortIds = Vector.empty
        )

      val outputNode =
        createCompiledNode(
          group = group,
          nodeId = outputNodeId,
          slotIds = outputSlotIds,
          groupOrder = groupOrder + 0.5,
          viewRole = DenseNodeView.Output,
          viewKind = DenseNodeView.Output,
          inputPortIds = Vector.empty,
          outputPortIds = outputPortIds
        )

      val linkType =
        if group.splitLinkType.isEmpty then "share-all"
        else group.splitLinkType

      val splitLink =
        DenseCompiledViewLink(
          id = DenseRuntimeIds.splitLink(group.deviceId, group.definitionId),
          linkType = linkType,
          sourceSlotIds = inputSlotIds,
          targetSlotIds = outputSlotIds,
          targetSlotIdBySourceSlotId = inputSlotIds.zip(outputSlotIds).toMap
        )

      GroupExpansion(
        groupId = group.id,
        nodes = Vector(inputNode, outputNode),
        slots = orderedSlots,
        splitLinks = Vector(splitLink),
        binding = createSplitStorageGroupNodeBinding(
          inputNodeId,
          outputNodeId
        )
      )

    else
      val slotViews =
        sourceSlots.map { sourceSlot =>
          compileSlotView(
            topology = topology,
            group = group,
            sourceSlot = sourceSlot,
            nodeId = baseNodeId,
            suffix = "",
            inheritInitialState = true
          )
        }

      val viewRole =
        if hasInputBinding then DenseNodeView.Input
        else if hasOutputBinding then DenseNodeView.Output
        else DenseNodeView.Input

      val node =
        createCompiledNode(
          group = group,
          nodeId = baseNodeId,
          slotIds = slotViews.map(_.id),
          groupOrder = groupOrder,
          viewRole = viewRole,
          viewKind = DenseNodeView.Single,
          inputPortIds = inputPortIds,
          outputPortIds = outputPortIds
        )

      GroupExpansion(
        groupId = group.id,
        nodes = Vector(node),
        slots = slotViews,
        splitLinks = Vector.empty,
        binding = DenseStorageGroupNodeBinding.single(
          nodeId = baseNodeId,
          hasInputBinding = hasInputBinding,
          hasOutputBinding = hasOutputBinding
        )
      )

  private def createSplitStorageGroupNodeBinding(
      inputNodeId: String,
      outputNodeId: String
  ): DenseStorageGroupNodeBinding =
    DenseStorageGroupNodeBinding.split(inputNodeId, outputNodeId)

  private def createCompiledNode(
      group: CompiledStorageSlotGroup,
      nodeId: String,
      slotIds: Vector[String],
      groupOrder: Double,
      viewRole: String,
      viewKind: String,
      inputPortIds: Vector[String],
      outputPortIds: Vector[String]
  ): DenseCompiledNode =
    DenseCompiledNode(
      id = nodeId,
      deviceId = group.deviceId,
      storageSlotGroupId = group.id,
      sourceStorageSlotGroupId = group.definitionId,
      viewRole = viewRole,
      viewKind = viewKind,
      slotIds = slotIds,
      inputPortIds = inputPortIds,
      outputPortIds = outputPortIds,
      groupOrder = groupOrder,
      synthetic = group.synthetic
    )

  private def compileSlotView(
      topology: DenseTopology,
      group: CompiledStorageSlotGroup,
      sourceSlot: CompiledStorageSlot,
      nodeId: String,
      suffix: String,
      inheritInitialState: Boolean
  ): DenseCompiledSlotView =
    val canonicalSlotId =
      topology.slotAliases.getOrElse(
        sourceSlot.id,
        sourceSlot.canonicalSlotId
      )

    DenseCompiledSlotView(
      id = DenseRuntimeIds.slot(
        nodeId,
        sourceSlot.slotDefinitionId,
        suffix
      ),
      nodeId = nodeId,
      storageSlotGroupId = group.id,
      sourceStorageSlotGroupId = group.definitionId,
      sourceSlotId = sourceSlot.slotDefinitionId,
      compiledSlotId = Some(sourceSlot.id),
      canonicalSlotId = Some(canonicalSlotId),
      initialStateFromSlotId = Option.when(inheritInitialState)(sourceSlot.id),
      capacityOverride = None,
      domainOverride = None,
      synthetic = false
    )

  /**
   * 每个已声明的 synthetic 组对应一个单节点、一个空槽位。
   * 固定版本中管道族和其他设备的 synthetic 容量均为 1。
   */
  private def addSyntheticNode(
      topology: DenseTopology,
      group: CompiledStorageSlotGroup,
      groupOrder: Double,
      inputPortIds: Vector[String],
      outputPortIds: Vector[String]
  ): GroupExpansion =
    val isInput =
      group.definitionId match
        case "synthetic-input"  => true
        case "synthetic-output" => false
        case _                  => inputPortIds.nonEmpty

    val nodeId =
      DenseRuntimeIds.node(group.deviceId, group.definitionId)

    val slotId =
      DenseRuntimeIds.syntheticSlot(nodeId)

    val sourceSlot =
      group.slotIds.iterator.flatMap(topology.slots.get).nextOption()

    val canonicalSlotId =
      sourceSlot.map { slot =>
        topology.slotAliases.getOrElse(slot.id, slot.canonicalSlotId)
      }

    val slot =
      DenseCompiledSlotView(
        id = slotId,
        nodeId = nodeId,
        storageSlotGroupId = group.id,
        sourceStorageSlotGroupId = group.definitionId,
        sourceSlotId = "slot_1",
        compiledSlotId = sourceSlot.map(_.id),
        canonicalSlotId = canonicalSlotId,
        initialStateFromSlotId = None,
        capacityOverride = Some(1),
        domainOverride = Some(group.kind),
        synthetic = true
      )

    val node =
      createCompiledNode(
        group = group,
        nodeId = nodeId,
        slotIds = Vector(slotId),
        groupOrder = groupOrder,
        viewRole =
          if isInput then DenseNodeView.Input
          else DenseNodeView.Output,
        viewKind = DenseNodeView.Single,
        inputPortIds =
          if isInput then inputPortIds
          else Vector.empty,
        outputPortIds =
          if isInput then Vector.empty
          else outputPortIds
      )

    GroupExpansion(
      groupId = group.id,
      nodes = Vector(node),
      slots = Vector(slot),
      splitLinks = Vector.empty,
      binding = DenseStorageGroupNodeBinding.single(
        nodeId = nodeId,
        hasInputBinding = isInput,
        hasOutputBinding = !isInput
      )
    )
