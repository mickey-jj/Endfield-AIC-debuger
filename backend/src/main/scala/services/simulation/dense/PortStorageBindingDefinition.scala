package services.simulation.dense

import io.circe.Codec

final case class PortStorageBindingDefinition(
    id: String,
    portGroupId: String,
    storageSlotGroupId: String
) derives Codec.AsObject
