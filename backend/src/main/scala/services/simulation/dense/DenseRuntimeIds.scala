package services.simulation.dense

/**
 * 运行图 ID 与 DenseIds 的物理拓扑 ID 分开构造。
 * transfer edge 始终直接引用已有物理连接 ID。
 */
object DenseRuntimeIds:

  def node(deviceId: String, storageGroupDefinitionId: String): String =
    s"$deviceId/node:$storageGroupDefinitionId"

  def inputNode(baseNodeId: String): String =
    s"$baseNodeId.input-view"

  def outputNode(baseNodeId: String): String =
    s"$baseNodeId.output-view"

  def slot(
      nodeId: String,
      slotDefinitionId: String,
      suffix: String = ""
  ): String =
    s"$nodeId/slot:$slotDefinitionId$suffix"

  def syntheticSlot(nodeId: String): String =
    slot(nodeId, "slot_1")

  def splitLink(
      deviceId: String,
      storageGroupDefinitionId: String
  ): String =
    s"link:$deviceId:$storageGroupDefinitionId:input-view-to-output-view"

  def edge(
      sourceNodeId: String,
      targetNodeId: String,
      physicalConnectionId: String
  ): String =
    s"edge:$sourceNodeId:$targetNodeId:$physicalConnectionId"
