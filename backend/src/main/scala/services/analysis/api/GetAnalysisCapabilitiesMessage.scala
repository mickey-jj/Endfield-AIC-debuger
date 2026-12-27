package services.analysis.api

import cats.effect.IO
import java.sql.Connection
import services.analysis.objects.apiTypes.AnalysisCapabilities
import services.analysis.utils.AnalysisProtocol
import services.system.api.NoRequestMessage

final case class GetAnalysisCapabilitiesMessage() extends NoRequestMessage[AnalysisCapabilities]:
  def plan(connection: Option[Connection]): IO[AnalysisCapabilities] =
    IO.pure(AnalysisProtocol.capabilities)
