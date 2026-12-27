package services.analysis.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import io.circe.Json

final case class AnalysisSection(
    version: Int,
    data: Json
)

object AnalysisSection:
  given Codec.AsObject[AnalysisSection] = deriveCodec
