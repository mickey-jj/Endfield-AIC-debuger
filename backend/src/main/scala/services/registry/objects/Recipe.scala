package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class Recipe(
  id: String,
  name: String,
  facility: String,
  durationMs: Int,
  inputs: List[List[Quantity]],
  outputs: List[Quantity],
  environment: Int,
  probabilityUnverified: Boolean,
  source: String,
  group: String
)

object Recipe:
  given Codec.AsObject[Recipe] = deriveCodec
