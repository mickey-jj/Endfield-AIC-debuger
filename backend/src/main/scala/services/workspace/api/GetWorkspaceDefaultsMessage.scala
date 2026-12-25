package services.workspace.api

import cats.effect.IO
import java.sql.Connection
import services.registry.objects.Catalog
import services.system.api.NoRequestMessage
import services.workspace.objects.WorkspaceDefaultsResponse
import services.workspace.utils.WorkspaceDefaults

final case class GetWorkspaceDefaultsMessage(catalog: Catalog) extends NoRequestMessage[WorkspaceDefaultsResponse]:
  def plan(connection: Option[Connection]): IO[WorkspaceDefaultsResponse] =
    IO.delay(WorkspaceDefaultsResponse(WorkspaceDefaults.defaultWorkspace(catalog), WorkspaceDefaults.templates))
