package services.blueprint.api

import cats.effect.IO
import java.sql.Connection
import services.blueprint.objects.{Device, FactoryLayout}
import services.blueprint.utils.BusTopology
import services.registry.objects.Catalog
import services.system.api.APIMessage

final case class ResolveBusContextMessage(layout: FactoryLayout, catalog: Catalog,
    selected: Set[String]) extends APIMessage[List[Device]]:
  def plan(connection: Option[Connection]): IO[List[Device]] =
    IO.delay {
      val definitions = catalog.facilities.map(definition => definition.id -> definition).toMap
      BusTopology.selectionContext(layout, definitions, selected)
    }
