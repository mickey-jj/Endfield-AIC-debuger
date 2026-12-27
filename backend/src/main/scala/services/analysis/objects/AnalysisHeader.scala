package services.analysis.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec


final case class AnalysisHeader(
    verdict: String,
    issues: Vector[String],
    rate: Int,
    stride: Int,
    lastTick: Int,
    links: Vector[(String, String, Boolean)],
    priorities: Map[String, Map[String, Int]]
)

object AnalysisHeader:
  given Codec.AsObject[AnalysisHeader] = deriveCodec
