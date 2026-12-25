package services.workspace.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.Warehouse

final case class RegionWorkspace(
  schema: Int,
  ruleVersion: String,
  id: String,
  name: String,
  region: String,
  sharedWarehouse: Warehouse,
  bases: List[BaseInstance]
)

object RegionWorkspace:
  given Codec.AsObject[RegionWorkspace] = deriveCodec
