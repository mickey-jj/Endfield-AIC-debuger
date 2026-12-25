package services.simulation.dense

import io.circe.Codec

final case class CompiledPortRouting(
    priorityGroup: Int,
    roundRobinSeed: Int
) derives Codec.AsObject
