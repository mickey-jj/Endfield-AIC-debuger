package services.simulation.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum PhaseOrder:
  case VerifyBoth, DrainFirst, CommitFirst

object PhaseOrder:
  given Encoder[PhaseOrder] = EnumCodec.encoder
  given Decoder[PhaseOrder] = EnumCodec.decoder(values)
