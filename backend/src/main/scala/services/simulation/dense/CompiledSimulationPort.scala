package services.simulation.dense

import io.circe.{Codec, Json}

/**
 * edge 为旋转后的世界外侧边。
 * flowEdge 为物品通过边时的世界运动方向。
 * cell 为端口所在实体格，neighborCell 为该边外侧的相邻格。
 */
final case class CompiledSimulationPort(
    id: String,
    deviceId: String,
    portGroupId: String,
    portDefinitionId: String,
    direction: PortDirection,
    kind: Int,
    isPipe: Boolean,
    localCell: GridPoint,
    rotatedLocalCell: GridPoint,
    cell: GridPoint,
    edge: GridEdge,
    flowEdge: GridEdge,
    neighborCell: GridPoint,
    storageSlotGroupIds: Vector[String],
    acceptRule: Json,
    admissionRule: Option[Json],
    priorityGroup: Int,
    roundRobinSeed: Int,
    explicitPriority: Boolean
) derives Codec.AsObject:
  def routingKey: String =
    DenseIds.routingKey(portGroupId, portDefinitionId)

  def routing: CompiledPortRouting =
    CompiledPortRouting(priorityGroup, roundRobinSeed)
