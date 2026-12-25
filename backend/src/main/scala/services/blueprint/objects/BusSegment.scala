package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class BusSegment(
  id: String,
  kind: String,
  edge: String,
  offset: Int
)

object BusSegment:
  given Codec.AsObject[BusSegment] = deriveCodec
