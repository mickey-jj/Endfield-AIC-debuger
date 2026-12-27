package services.analysis.api

import cats.effect.IO
import java.sql.Connection
import services.analysis.objects.apiTypes.{AnalysisRequest, AnalysisResponse}
import services.analysis.utils.{AnalysisEngine, AnalysisProtocol, ReplaySource}
import services.simulation.api.ReplayIndustrialMessage
import services.system.api.APIMessage

final case class AnalyzeIndustrialMessage(request: AnalysisRequest) extends APIMessage[AnalysisResponse]:
  def plan(connection: Option[Connection]): IO[AnalysisResponse] =
    IO.delay(AnalysisProtocol.validate(request)).flatMap {
      case Left(problem) => IO.pure(AnalysisProtocol.reject(request, Vector(problem)))
      case Right(_) =>
        for
          source <- ReplayIndustrialMessage(ReplaySource.request(request)).plan(connection)
          finalState <- source.map(ReplaySource.decode(request.revision, _))
            .scan[AnalysisEngine.State](AnalysisEngine.State.Initial)(AnalysisEngine.step(request.seconds))
            .takeThrough(state => !state.isInstanceOf[AnalysisEngine.State.Failed])
            .compile.lastOrError
        yield AnalysisEngine.finish(request, finalState)
    }
