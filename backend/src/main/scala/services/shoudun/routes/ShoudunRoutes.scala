package services.shoudun.routes

import cats.effect.IO
import org.http4s.HttpRoutes
import services.registry.objects.Catalog
import services.shoudun.api.SimulateShoudunMessage
import services.shoudun.objects.{ShoudunRequest, ShoudunResult}
import services.system.routes.ApiRoutes

object ShoudunRoutes:
  def apply(catalog: Catalog): HttpRoutes[IO] =
    ApiRoutes.post[SimulateShoudunMessage, ShoudunRequest, ShoudunResult](SimulateShoudunMessage(_, catalog))
