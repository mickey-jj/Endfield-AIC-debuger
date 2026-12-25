package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class ConditionChange(
  atMs: Long,
  device: String,
  powered: Option[Boolean],
  active: Option[Boolean]
)

object ConditionChange:
  given Codec.AsObject[ConditionChange] = deriveCodec
