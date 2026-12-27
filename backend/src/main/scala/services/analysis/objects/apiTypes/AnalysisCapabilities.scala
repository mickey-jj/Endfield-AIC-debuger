package services.analysis.objects.apiTypes

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec


final case class AnalysisCapabilities(
    protocolVersion: Int,
    blueprintSchemaVersion: Int,
    source: String,
    sections: Map[String, Int]
)

object AnalysisCapabilities:
  given Codec.AsObject[AnalysisCapabilities] = deriveCodec
