package services.registry.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum PortType:
  case Input, Output

object PortType:
  given Encoder[PortType] = EnumCodec.encoder
  given Decoder[PortType] = EnumCodec.decoder(values)
