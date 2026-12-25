package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class GateSettings(
  allowedItem: Option[String],
  quota: Option[Int],
  observedPeriodMs: Option[Int]
)

object GateSettings:
  given Codec.AsObject[GateSettings] = deriveCodec
