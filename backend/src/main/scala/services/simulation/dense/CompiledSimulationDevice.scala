package services.simulation.dense

import io.circe.Codec

final case class CompiledSimulationDevice(
    id: String,
    sourceEntityId: String,
    definitionId: String,
    placementOrder: Int,
    position: GridPoint,
    rotation: GridRotation,
    footprint: GridRectSize,
    tags: Vector[String],
    occupiedCells: Vector[GridPoint],
    storageSlotGroupIds: Vector[String],
    portIds: Vector[String],
    routing: Map[String, CompiledPortRouting],
    isTransport: Boolean,
    cheatSource: Option[DenseCheatSource] = None
) derives Codec.AsObject
