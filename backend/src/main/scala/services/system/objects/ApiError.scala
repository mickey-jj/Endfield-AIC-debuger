package services.system.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class ApiError(
  message: String
)

object ApiError:
  given Codec.AsObject[ApiError] = deriveCodec
