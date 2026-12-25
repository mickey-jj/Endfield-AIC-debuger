package services.workspace.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.simulation.objects.RunOptions

final case class WorkspaceRequest(
  revision: Int,
  workspace: RegionWorkspace,
  options: Option[RunOptions] = None
)

object WorkspaceRequest:
  given Codec.AsObject[WorkspaceRequest] = deriveCodec
