package services.analysis.routes

import cats.effect.IO
import cats.syntax.semigroupk.*
import org.http4s.HttpRoutes
import services.analysis.api.{AnalyzeIndustrialMessage, GetAnalysisCapabilitiesMessage}
import services.analysis.objects.apiTypes.{AnalysisCapabilities, AnalysisRequest, AnalysisResponse}
import services.system.routes.ApiRoutes

object AnalysisRoutes:
  def apply(): HttpRoutes[IO] =
    ApiRoutes.get[GetAnalysisCapabilitiesMessage, AnalysisCapabilities](GetAnalysisCapabilitiesMessage()) <+>
      ApiRoutes.post[AnalyzeIndustrialMessage, AnalysisRequest, AnalysisResponse](AnalyzeIndustrialMessage.apply)
