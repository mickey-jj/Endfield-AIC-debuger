package services.simulation.dense

/**
 * 所附源码没有上游编译产物的 ID 构造函数。
 * 此处采用带类型前缀、分段转义的稳定 ID。
 *
 * 设备 ID 保持原实体 ID。其余 ID 只依赖原始身份和方向，
 * 不依赖 Map 遍历顺序、放置顺序、时间或随机数。
 */
object DenseIds:
  private def part(value: String): String =
    value.replace("%", "%25").replace(":", "%3A")

  def device(entityId: String): String =
    entityId

  def storageGroup(entityId: String, groupId: String): String =
    s"group:${part(entityId)}:${part(groupId)}"

  def slot(entityId: String, groupId: String, slotId: String): String =
    s"slot:${part(entityId)}:${part(groupId)}:${part(slotId)}"

  def port(
      entityId: String,
      groupId: String,
      portId: String,
      direction: PortDirection
  ): String =
    s"port:${part(entityId)}:${part(groupId)}:${part(portId)}:${direction.wireName}"

  def connection(sourcePortId: String, targetPortId: String): String =
    s"connection:${part(sourcePortId)}:${part(targetPortId)}"

  def transportCell(
      entityId: String,
      position: GridPoint,
      isPipe: Boolean
  ): String =
    val medium = if isPipe then "pipe" else "belt"
    s"cell:${part(entityId)}:${position.x}:${position.y}:$medium"

  def routingKey(groupId: String, portId: String): String =
    s"$groupId.$portId"
