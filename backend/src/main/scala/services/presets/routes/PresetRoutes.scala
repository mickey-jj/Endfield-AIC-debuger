package services.presets.routes

import cats.effect.IO
import cats.syntax.semigroupk.*
import io.circe.JsonObject
import org.http4s.HttpRoutes
import services.presets.api.GetPresetsMessage
import services.presets.objects.PresetCatalog
import services.registry.objects.Catalog
import services.system.routes.ApiRoutes

object PresetRoutes:
  def apply(catalog: Catalog): HttpRoutes[IO] =
    ApiRoutes.get[GetPresetsMessage, PresetCatalog](GetPresetsMessage(catalog)) <+>
    ApiRoutes.post[GetPresetsMessage, JsonObject, PresetCatalog](_ => GetPresetsMessage(catalog))
