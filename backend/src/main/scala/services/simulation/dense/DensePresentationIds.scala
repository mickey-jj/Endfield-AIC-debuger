package services.simulation.dense

/**
 * 上游展示拓扑的编译 ID 构造规则。
 *
 * 帧使用展示拓扑 ID：设备、端口、节点、槽位视图与传输边均按上游模板拼接，
 * 不做任何转义。虚拟仓库与武陵重建仓使用上游固定设备 ID。
 */
private[dense] object DensePresentationIds:

  final case class Ids(
      devices: Map[String, String],
      ports: Map[String, String],
      nodes: Map[String, String],
      slots: Vector[String],
      edges: Vector[String]
  )

  private val DepotDeviceId: String = "regional-rebuilding-depot:wuling"

  private def deviceId(topology: DenseTopology, deviceId: String): String =
    if deviceId == DenseVirtualWarehouse.DeviceId then
      s"device:warehouse:${topology.baseId}"
    else if deviceId == DenseRebuildingDepot.DeviceId then DepotDeviceId
    else s"device:$deviceId"

  def build(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology
  ): Ids =
    val devices = topology.deviceOrder
      .map(id => id -> deviceId(topology, id))
      .toMap

    val ports = topology.portOrder
      .flatMap(topology.ports.get)
      .map { port =>
        port.id ->
          s"${devices(port.deviceId)}/port:${port.portGroupId}.${port.portDefinitionId}.${port.direction.wireName}"
      }
      .toMap

    val nodes = runtime.nodeOrder
      .flatMap(runtime.nodes.get)
      .map { node =>
        val base =
          s"${devices(node.deviceId)}/node:${node.sourceStorageSlotGroupId}"
        val id =
          if node.isSplit then s"$base.${node.viewRole}" else base

        node.id -> id
      }
      .toMap

    val slots = runtime.slotOrder.map { viewId =>
      val view = runtime.slots(viewId)
      val node = runtime.nodes(view.nodeId)
      val suffix =
        if !node.isSplit then ""
        else if node.isInputView then ".in-view"
        else ".out-view"

      s"${nodes(node.id)}/slot:${view.sourceSlotId}$suffix"
    }

    val edges = runtime.edgeOrder.map { edgeId =>
      val edge = runtime.transferEdges(edgeId)

      s"edge:${nodes(edge.sourceNodeId)}:${nodes(edge.targetNodeId)}:" +
        s"connection:${ports(edge.sourcePortId)}->${ports(edge.targetPortId)}"
    }

    Ids(
      devices = devices,
      ports = ports,
      nodes = nodes,
      slots = slots,
      edges = edges
    )
