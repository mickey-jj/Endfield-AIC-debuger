package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class PortRef(
  device: String,
  port: String
)

object PortRef:
  given Codec.AsObject[PortRef] = deriveCodec
