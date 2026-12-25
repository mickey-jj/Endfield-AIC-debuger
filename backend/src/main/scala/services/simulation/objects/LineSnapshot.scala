package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class LineSnapshot(
  id: String,
  moved: Int,
  inTransit: Int,
  perMinute: Int,
  items: List[String],
  blocked: Boolean
)

object LineSnapshot:
  given Codec.AsObject[LineSnapshot] = deriveCodec
