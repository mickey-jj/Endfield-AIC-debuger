package services.selection.routes

import cats.effect.IO
import cats.syntax.all.*
import org.http4s.HttpRoutes
import services.registry.objects.Catalog
import services.selection.api.{AnalyseSelectionMessage, SimulateSelectionMessage}
import services.selection.objects.{SelectionAnalysis, SelectionRequest}
import services.simulation.objects.apiTypes.CanvasSimulationResult
import services.system.routes.ApiRoutes

object SelectionRoutes:
  def apply(catalog: Catalog): HttpRoutes[IO] =
    ApiRoutes.post[AnalyseSelectionMessage, SelectionRequest, SelectionAnalysis](AnalyseSelectionMessage(_, catalog)) <+>
      ApiRoutes.post[SimulateSelectionMessage, SelectionRequest, CanvasSimulationResult](SimulateSelectionMessage(_, catalog))
