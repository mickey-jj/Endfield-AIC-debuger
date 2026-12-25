package services.simulation.objects.priority

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class PriorityNeighbor(
    definitionId: String,
    placementOrder: Long
)

object PriorityNeighbor:
  given Codec[PriorityNeighbor] = deriveCodec[PriorityNeighbor]
