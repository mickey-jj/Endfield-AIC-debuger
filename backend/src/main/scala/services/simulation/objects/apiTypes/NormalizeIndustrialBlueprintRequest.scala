package services.simulation.objects.apiTypes

import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec

final case class NormalizeIndustrialBlueprintRequest(
  revision: Long,
  blueprint: Json
)

object NormalizeIndustrialBlueprintRequest:
  given Codec.AsObject[NormalizeIndustrialBlueprintRequest] =
    deriveCodec[NormalizeIndustrialBlueprintRequest]
