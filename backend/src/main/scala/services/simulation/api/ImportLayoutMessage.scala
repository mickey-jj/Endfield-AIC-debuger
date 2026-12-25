package services.simulation.api

import cats.effect.IO
import io.circe.Json
import io.circe.syntax.*
import java.sql.Connection
import services.blueprint.objects.FactoryLayout
import services.registry.objects.Catalog
import services.simulation.dense.{DenseCanvasDocument, DenseCanvasMapping, DenseSimulation, ResourcePlacement}
import services.system.api.APIMessage

final case class ImportLayoutMessage(layout: FactoryLayout, catalog: Catalog) extends APIMessage[Json]:
  def plan(connection: Option[Connection]): IO[Json] =
    DenseSimulation.catalog.map { dense =>
      // Old presets used the in-game names for the pump and admission gates.
      // Derive their port mapping geometrically with the same mirror as the other facilities.
      val aliases = Map("pump_1" -> "water_pump_1", "log_conditioner" -> "log_admission",
        "log_pipe_conditioner" -> "pipe_admission")
      val renamed = catalog.copy(facilities = catalog.facilities.map { f =>
        f.copy(id = aliases.getOrElse(f.id, f.id))
      })
      val derived = DenseCanvasMapping.derive(renamed, dense)
      val mapping = derived.copy(defs = derived.defs ++ aliases.flatMap { case (old, id) =>
        derived.defMap(id).map(old -> _)
      })
      DenseCanvasDocument.convert(layout, catalog, dense, mapping) match
        case Left(problem) => Json.obj("error" -> problem.asJson)
        case Right(value) =>
          val warnings = value.issues.map(_.message) ++
            Option.when(value.schedule.nonEmpty)("旧图供电时间表不随蓝图迁移。")
          Json.obj("blueprint" -> ResourcePlacement.fromLegacy(value.document.asJson, layout), "warnings" -> warnings.asJson)
    }
