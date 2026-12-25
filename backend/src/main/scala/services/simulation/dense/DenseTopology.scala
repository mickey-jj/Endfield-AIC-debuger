package services.simulation.dense

import io.circe.Codec

/**
 * schema 7 原始蓝图至物理连接的只读编译产物。
 * 编译入口不接受此类型作为蓝图或目录输入。
 */
final case class DenseTopology(
    schemaVersion: Int,
    blueprintId: String,
    baseId: String,
    deviceOrder: Vector[String],
    devices: Map[String, CompiledSimulationDevice],
    storageSlotGroupOrder: Vector[String],
    storageSlotGroups: Map[String, CompiledStorageSlotGroup],
    slotOrder: Vector[String],
    slots: Map[String, CompiledStorageSlot],
    slotAliases: Map[String, String],
    slotLinks: Vector[CompiledSlotLink],
    occupancy: Map[String, CompiledOccupiedCell],
    transportCells: Vector[CompiledTransportCell],
    portOrder: Vector[String],
    ports: Map[String, CompiledSimulationPort],
    connections: Vector[CompiledSimulationPhysicalConnection]
) derives Codec.AsObject:
  def deviceAt(position: GridPoint): Vector[String] =
    occupancy.get(position.key).fold(Vector.empty[String])(_.deviceIds)

  def canonicalSlot(id: String): Option[CompiledStorageSlot] =
    slotAliases.get(id).flatMap(slots.get)

  def canonicalSlot(endpoint: SlotEndpoint): Option[CompiledStorageSlot] =
    Option.when(endpoint.isLocalTo(baseId))(endpoint.compiledId)
      .flatMap(id => canonicalSlot(id))

  def overlappingCells: Vector[CompiledOccupiedCell] =
    occupancy.valuesIterator.filter(_.overlaps).toVector
      .sortBy(cell => (cell.position.y, cell.position.x))

  def outgoing(portId: String): Vector[CompiledSimulationPhysicalConnection] =
    connections.filter(_.sourcePortId == portId)

  def incoming(portId: String): Vector[CompiledSimulationPhysicalConnection] =
    connections.filter(_.targetPortId == portId)
