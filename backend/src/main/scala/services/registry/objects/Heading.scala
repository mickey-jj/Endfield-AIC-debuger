package services.registry.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum Heading:
  case North, East, South, West

object Heading:
  given Encoder[Heading] = EnumCodec.encoder
  given Decoder[Heading] = EnumCodec.decoder(values)
