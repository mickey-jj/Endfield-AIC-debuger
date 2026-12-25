package services.simulation.objects.apiTypes

import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec

final case class IndustrialRequest(
  revision: Long,
  blueprint: Json,
  seconds: Int,
    strictBase: Option[Boolean] = None
)

object IndustrialRequest:
  given Codec.AsObject[IndustrialRequest] = deriveCodec[IndustrialRequest]
