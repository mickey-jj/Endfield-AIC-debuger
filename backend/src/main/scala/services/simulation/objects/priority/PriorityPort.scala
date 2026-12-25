package services.simulation.objects.priority

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class PriorityPort(
    id: String,
    neighbor: Option[PriorityNeighbor],
    available: Boolean,
    explicitPriority: Option[Double] = None,
    customPriority: Option[Double] = None
)

object PriorityPort:
  given Codec[PriorityPort] = deriveCodec[PriorityPort]
