package services.simulation.api

import cats.effect.IO
import io.circe.Json
import java.sql.Connection
import services.simulation.dense.DenseSimulation
import services.system.api.NoRequestMessage

final case class GetDenseCatalogMessage() extends NoRequestMessage[Json]:
  def plan(connection: Option[Connection]): IO[Json] = DenseSimulation.catalog
