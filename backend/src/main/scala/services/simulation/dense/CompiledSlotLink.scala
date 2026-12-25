package services.simulation.dense

import io.circe.Codec

final case class CompiledSlotLink(
    sourceSlotId: String,
    targetSlotId: String,
    isAlias: Boolean,
    definition: SlotLinkDefinition
) derives Codec.AsObject
