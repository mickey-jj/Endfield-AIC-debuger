package services.workspace.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class WorkspaceDefaultsResponse(
  workspace: RegionWorkspace,
  templates: List[BaseTemplate]
)

object WorkspaceDefaultsResponse:
  given Codec.AsObject[WorkspaceDefaultsResponse] = deriveCodec
