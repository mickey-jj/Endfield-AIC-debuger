package services.blueprint.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum Verdict:
  case Accepted, Rejected, Pending

object Verdict:
  given Encoder[Verdict] = EnumCodec.encoder
  given Decoder[Verdict] = EnumCodec.decoder(values)
