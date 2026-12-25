package services.presets.api

import cats.effect.IO
import java.sql.Connection
import services.presets.objects.PresetCatalog
import services.presets.utils.BuiltInPresets
import services.registry.objects.Catalog
import services.system.api.NoRequestMessage

final case class GetPresetsMessage(catalog: Catalog) extends NoRequestMessage[PresetCatalog]:
  def plan(connection: Option[Connection]): IO[PresetCatalog] = IO.delay(BuiltInPresets.build(catalog))
