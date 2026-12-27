package services.analysis.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec


final case class AnalysisPowerChange(
    device: String,
    atMs: Long,
    powered: Boolean
)

object AnalysisPowerChange:
  given Codec.AsObject[AnalysisPowerChange] = deriveCodec
