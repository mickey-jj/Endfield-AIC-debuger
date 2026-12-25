package services.blueprint.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum Severity:
  case Reject, Pending, Warning

object Severity:
  given Encoder[Severity] = EnumCodec.encoder
  given Decoder[Severity] = EnumCodec.decoder(values)
