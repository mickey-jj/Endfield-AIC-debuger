package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class PortDef(
  id: String,
  medium: Medium,
  direction: PortType,
  cell: Cell,
  side: Heading,
  level: Int
)

object PortDef:
  given Codec.AsObject[PortDef] = deriveCodec
