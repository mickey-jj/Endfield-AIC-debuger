package services.registry.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class FacilityDef(
  id: String,
  name: String,
  size: Option[Cell],
  role: FacilityRole,
  ports: List[PortDef],
  power: Option[Int],
  geometrySource: Option[String],
  notes: Option[String],
  buffer: Option[Int]
)

object FacilityDef:
  given Codec.AsObject[FacilityDef] = deriveCodec
