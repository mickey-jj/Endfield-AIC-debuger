package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class Material(
  id: String,
  name: String,
  phase: String,
  medium: Option[Medium]
)

object Material:
  given Codec.AsObject[Material] = deriveCodec
