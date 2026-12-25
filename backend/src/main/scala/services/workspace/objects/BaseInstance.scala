package services.workspace.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.FactoryLayout

final case class BaseInstance(
  id: String,
  name: String,
  templateId: String,
  region: String,
  powerBonusKw: Int,
  layout: FactoryLayout
)

object BaseInstance:
  given Codec.AsObject[BaseInstance] = deriveCodec
