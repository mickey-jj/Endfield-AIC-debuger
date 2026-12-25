package services.workspace.routes

import cats.effect.IO
import cats.syntax.all.*
import io.circe.JsonObject
import org.http4s.HttpRoutes
import services.registry.objects.Catalog
import services.system.routes.ApiRoutes
import services.workspace.api.{DiagnoseWorkspaceMessage, GetWorkspaceDefaultsMessage, SimulateWorkspaceMessage}
import services.workspace.objects.{WorkspaceDefaultsResponse, WorkspaceDiagnosis, WorkspaceRequest, WorkspaceSimulationResult}

object WorkspaceRoutes:
  def apply(catalog: Catalog): HttpRoutes[IO] =
    ApiRoutes.get[GetWorkspaceDefaultsMessage, WorkspaceDefaultsResponse](GetWorkspaceDefaultsMessage(catalog)) <+>
    ApiRoutes.post[GetWorkspaceDefaultsMessage, JsonObject, WorkspaceDefaultsResponse](_ => GetWorkspaceDefaultsMessage(catalog)) <+>
      ApiRoutes.post[DiagnoseWorkspaceMessage, WorkspaceRequest, WorkspaceDiagnosis](DiagnoseWorkspaceMessage(_, catalog)) <+>
      ApiRoutes.post[SimulateWorkspaceMessage, WorkspaceRequest, WorkspaceSimulationResult](SimulateWorkspaceMessage(_, catalog))
