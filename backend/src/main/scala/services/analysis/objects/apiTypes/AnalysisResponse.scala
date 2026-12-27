package services.analysis.objects.apiTypes

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.analysis.objects.{AnalysisSection, AnalysisStatus}

final case class AnalysisResponse(
    protocolVersion: Int,
    runId: String,
    revision: Long,
    status: AnalysisStatus,
    issues: Vector[String],
    sections: Map[String, AnalysisSection]
)

object AnalysisResponse:
  given Codec.AsObject[AnalysisResponse] = deriveCodec
