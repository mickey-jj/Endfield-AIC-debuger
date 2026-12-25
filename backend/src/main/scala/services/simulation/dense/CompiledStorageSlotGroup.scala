package services.simulation.dense

import io.circe.Codec

final case class CompiledStorageSlotGroup(
    id: String,
    deviceId: String,
    definitionId: String,
    kind: Int,
    splitLinkType: String,
    slotIds: Vector[String],
    inputPortIds: Vector[String],
    outputPortIds: Vector[String],
    synthetic: Boolean
) derives Codec.AsObject
