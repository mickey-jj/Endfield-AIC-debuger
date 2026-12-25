package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class Quantity(
  item: String,
  count: Int
)

object Quantity:
  given Codec.AsObject[Quantity] = deriveCodec
