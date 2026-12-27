package services.analysis.objects.apiTypes

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import io.circe.Json
import services.analysis.objects.AnalysisPowerChange

final case class AnalysisRequest(
    protocolVersion: Int,
    runId: String,
    revision: Long,
    blueprint: Json,
    seconds: Int,
    strictBase: Boolean,
    powerChanges: Vector[AnalysisPowerChange],
    sections: Vector[String]
)

object AnalysisRequest:
  given Codec.AsObject[AnalysisRequest] = deriveCodec
