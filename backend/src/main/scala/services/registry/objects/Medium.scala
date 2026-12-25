package services.registry.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum Medium:
  case Belt, Pipe

object Medium:
  given Encoder[Medium] = EnumCodec.encoder
  given Decoder[Medium] = EnumCodec.decoder(values)
