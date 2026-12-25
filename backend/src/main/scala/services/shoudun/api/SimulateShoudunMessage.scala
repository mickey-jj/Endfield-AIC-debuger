package services.shoudun.api

import cats.effect.IO
import java.sql.Connection
import services.registry.objects.Catalog
import services.shoudun.objects.{ShoudunRequest, ShoudunResult}
import services.shoudun.utils.ShoudunSimulation
import services.system.api.APIMessage

final case class SimulateShoudunMessage(request: ShoudunRequest, catalog: Catalog)
    extends APIMessage[ShoudunResult]:
  override def plan(connection: Option[Connection]): IO[ShoudunResult] =
    IO.delay(ShoudunSimulation.run(request, catalog))
