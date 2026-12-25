package services.registry.api

import cats.effect.IO
import java.sql.Connection
import services.registry.objects.Catalog
import services.system.api.NoRequestMessage

final case class GetCatalogMessage(catalog: Catalog) extends NoRequestMessage[Catalog]:
  def plan(connection: Option[Connection]): IO[Catalog] = IO.pure(catalog)
