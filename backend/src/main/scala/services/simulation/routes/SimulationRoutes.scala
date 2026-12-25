package services.simulation.routes

import cats.effect.IO
import cats.syntax.semigroupk.*
import io.circe.Json
import org.http4s.HttpRoutes
import services.registry.objects.Catalog
import services.blueprint.objects.FactoryLayout
import services.simulation.api.{GetDenseCatalogMessage, ImportLayoutMessage, NormalizeIndustrialBlueprintMessage, ReplayIndustrialMessage, SimulateBlueprintMessage, SimulateIndustrialMessage}
import services.simulation.objects.apiTypes.{IndustrialRequest, ReplayRequest}
import services.simulation.objects.apiTypes.{CanvasSimulationResult, NormalizeIndustrialBlueprintRequest, SimulateRequest}
import services.system.routes.ApiRoutes

object SimulationRoutes:
  def apply(catalog: Catalog): HttpRoutes[IO] =
    ApiRoutes.get[GetDenseCatalogMessage, Json](GetDenseCatalogMessage()) <+>
    ApiRoutes.stream[ReplayIndustrialMessage, ReplayRequest](ReplayIndustrialMessage.apply) <+>
    ApiRoutes.post[ImportLayoutMessage, FactoryLayout, Json](ImportLayoutMessage(_, catalog)) <+>
    ApiRoutes.post[SimulateIndustrialMessage, IndustrialRequest, Json](SimulateIndustrialMessage.apply) <+>
    ApiRoutes.post[SimulateBlueprintMessage, SimulateRequest, CanvasSimulationResult](SimulateBlueprintMessage(_, catalog)) <+>
      ApiRoutes.post[NormalizeIndustrialBlueprintMessage, NormalizeIndustrialBlueprintRequest, Json](
        NormalizeIndustrialBlueprintMessage.apply
      )
