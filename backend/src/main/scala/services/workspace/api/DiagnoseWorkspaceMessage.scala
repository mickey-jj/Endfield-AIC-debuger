package services.workspace.api

import cats.effect.IO
import java.sql.Connection
import services.registry.objects.Catalog
import services.system.api.APIMessage
import services.workspace.objects.{WorkspaceDiagnosis, WorkspaceRequest}
import services.workspace.utils.WorkspaceSimulation

final case class DiagnoseWorkspaceMessage(request: WorkspaceRequest, catalog: Catalog) extends APIMessage[WorkspaceDiagnosis]:
  def plan(connection: Option[Connection]): IO[WorkspaceDiagnosis] =
    IO.delay(WorkspaceSimulation.diagnose(request, catalog))
