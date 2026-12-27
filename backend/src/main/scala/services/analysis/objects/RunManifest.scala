package services.analysis.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec


final case class RunManifest(
    verdict: String,
    strictBase: Boolean,
    seconds: Int,
    rate: Int,
    firstTick: Int,
    lastTick: Int,
    frameCount: Int,
    totalTransfers: Long,
    entityCount: Int
)

object RunManifest:
  given Codec.AsObject[RunManifest] = deriveCodec
