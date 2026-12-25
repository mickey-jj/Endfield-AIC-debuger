package services.selection.api

import cats.effect.IO
import java.sql.Connection
import services.blueprint.api.{DiagnoseBlueprintMessage, ResolveBusContextMessage}
import services.blueprint.objects.apiTypes.DiagnoseRequest
import services.registry.objects.Catalog
import services.selection.objects.{SelectionAnalysis, SelectionRequest}
import services.selection.utils.SelectionGraph
import services.system.api.APIMessage

final case class AnalyseSelectionMessage(request: SelectionRequest, catalog: Catalog) extends APIMessage[SelectionAnalysis]:
  def plan(connection: Option[Connection]): IO[SelectionAnalysis] =
    ResolveBusContextMessage(request.layout, catalog, request.deviceIds.toSet).plan(connection).map { busContext =>
      SelectionGraph.project(request, catalog, busContext)
    }.flatMap { selection =>
      val diagnosis = DiagnoseRequest(request.revision, selection.layout, allowDraft = true)
      DiagnoseBlueprintMessage(diagnosis, selection.catalog, selection.virtualDefinitions).plan(connection).map { checked =>
        selection.analysis.copy(issues = selection.analysis.issues ++ checked.issues)
      }
    }
