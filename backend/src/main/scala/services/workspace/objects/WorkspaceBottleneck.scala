package services.workspace.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class WorkspaceBottleneck(
  baseId: String,
  baseName: String,
  deviceId: String,
  atMs: Long,
  status: String,
  cause: Option[String],
  details: String
)

object WorkspaceBottleneck:
  given Codec.AsObject[WorkspaceBottleneck] = deriveCodec
