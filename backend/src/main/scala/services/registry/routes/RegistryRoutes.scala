package services.registry.routes

import cats.effect.IO
import org.http4s.HttpRoutes
import services.registry.api.GetCatalogMessage
import services.registry.objects.Catalog
import services.system.routes.ApiRoutes

object RegistryRoutes:
  def apply(catalog: Catalog): HttpRoutes[IO] =
    ApiRoutes.get[GetCatalogMessage, Catalog](GetCatalogMessage(catalog))
