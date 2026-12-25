package services.selection.api

import cats.effect.IO
import java.sql.Connection
import services.blueprint.api.ResolveBusContextMessage
import services.blueprint.objects.{Severity, Verdict}
import services.registry.objects.Catalog
import services.selection.objects.SelectionRequest
import services.selection.utils.SelectionGraph
import services.simulation.api.SimulateBlueprintMessage
import services.simulation.objects.apiTypes.{CanvasSimulationResult, SimulateRequest}
import services.system.api.APIMessage

final case class SimulateSelectionMessage(request: SelectionRequest, catalog: Catalog)
    extends APIMessage[CanvasSimulationResult]:
  def plan(connection: Option[Connection]): IO[CanvasSimulationResult] =
    ResolveBusContextMessage(request.layout, catalog, request.deviceIds.toSet).plan(connection).map { busContext =>
      SelectionGraph.project(request, catalog, busContext)
    }.flatMap { selection =>
      val trial = SimulateRequest(request.revision, selection.layout, selection.options)
      SimulateBlueprintMessage(trial, selection.catalog, selection.virtualDefinitions).plan(connection).map { result =>
        val issues = selection.analysis.issues ++ result.issues
        val rejected = issues.exists(_.severity == Severity.Reject)
        val verdict = if rejected then Verdict.Rejected.toString else result.verdict
        val assumptions = result.assumptions :+
          "跨框线路保留原来的长度和相位。外部端点由虚拟源或虚拟汇接管。未指定起始口时使用场景设置或第一个端口。"
        if rejected then result.copy(verdict = verdict, issues = issues, timeline = Nil, events = Nil, detailFrames = Nil)
        else result.copy(verdict = verdict, issues = issues, assumptions = assumptions)
      }
    }
