package services.simulation.dense

import io.circe.Codec

/**
 * kind 是物品域位标志。物理介质只取决于 isPipe。
 */
final case class PortGroupDefinition(
    id: String,
    kind: Int,
    isPipe: Boolean,
    direction: PortDirection,
    ports: Vector[PortDefinition]
) derives Codec.AsObject
