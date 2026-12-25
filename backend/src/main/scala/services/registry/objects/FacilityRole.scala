package services.registry.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum FacilityRole:
  case Machine, Reactor, ExpandedReactor, Source, Sink, Splitter, Merger, Bridge, Gate, Tank, DepotIn, DepotOut, Passive, Unsupported
  case Storage

object FacilityRole:
  given Encoder[FacilityRole] = EnumCodec.encoder
  given Decoder[FacilityRole] = EnumCodec.decoder(values)
