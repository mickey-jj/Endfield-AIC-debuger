package services.simulation.dense

/**
 * DenseTopology 至设备存储节点及传输边的独立编译入口。
 *
 * 本阶段直接消费已有 DenseTopology，不修改 DenseTopologyCompiler，
 * 不重新执行蓝图解析、槽位别名求解、端口定位或物理连接发现。
 *
 * itemDomains 必须使用与端口 acceptRule.flags 相同的物品域位掩码。
 * 两参数入口将静态物品目录中的全部物品视为活跃物品。
 * 三参数入口允许调用方提供固定版上游对应的 activeItemIds。
 *
 * 所有结果均由输入值确定，编译过程不执行 IO。
 */
object DenseRuntimeNodeCompiler:

  def compile(
      topology: DenseTopology,
      itemDomains: Map[String, Int]
  ): DenseRuntimeNodeTopology =
    compile(
      topology = topology,
      itemDomains = itemDomains,
      activeItemIds = itemDomains.keySet
    )

  def compile(
      topology: DenseTopology,
      itemDomains: Map[String, Int],
      activeItemIds: Set[String]
  ): DenseRuntimeNodeTopology =
    val catalog =
      DenseAcceptRules.catalog(itemDomains, activeItemIds)

    val storage =
      DenseStorageViewCompiler.compile(topology)

    val transfers =
      DenseTransferEdgeCompiler.compile(
        topology = topology,
        boundNodeIdsByPortId = storage.boundNodeIdsByPortId,
        catalog = catalog
      )

    val orderedNodes = storage.nodes
    val orderedSlots = storage.slots
    val orderedEdges = transfers.edges

    val nodeIdsByDeviceId =
      orderedNodes.groupMap(_.deviceId)(_.id)

    val slotViewIdsByCompiledSlotId =
      orderedSlots
        .flatMap { slot =>
          slot.compiledSlotId.map(compiledSlotId => compiledSlotId -> slot.id)
        }
        .groupMap(_._1)(_._2)

    val edgeIdsByOutputPortId =
      orderedEdges.groupMap(_.sourcePortId)(_.id)

    val edgeIdsByInputPortId =
      orderedEdges.groupMap(_.targetPortId)(_.id)

    val edgeIdsByPhysicalConnectionId =
      orderedEdges.groupMap(_.physicalConnectionId)(_.id)

    DenseRuntimeNodeTopology(
      schemaVersion = topology.schemaVersion,
      blueprintId = topology.blueprintId,
      baseId = topology.baseId,
      deviceOrder = topology.deviceOrder,
      nodeOrder = orderedNodes.map(_.id),
      nodes = orderedNodes.map(node => node.id -> node).toMap,
      nodeIdsByDeviceId = nodeIdsByDeviceId,
      nodeBindingsByStorageGroupId = storage.bindings,
      boundNodeIdsByPortId = storage.boundNodeIdsByPortId,
      slotOrder = orderedSlots.map(_.id),
      slots = orderedSlots.map(slot => slot.id -> slot).toMap,
      slotViewIdsByCompiledSlotId = slotViewIdsByCompiledSlotId,
      splitLinks = storage.splitLinks,
      physicalConnectionOrder = topology.connections.map(_.id),
      edgeOrder = orderedEdges.map(_.id),
      transferEdges = orderedEdges.map(edge => edge.id -> edge).toMap,
      edgeIdsByOutputPortId = edgeIdsByOutputPortId,
      edgeIdsByInputPortId = edgeIdsByInputPortId,
      edgeIdsByPhysicalConnectionId = edgeIdsByPhysicalConnectionId,
      diagnostics = transfers.diagnostics
    )
