package services.blueprint.routes

import cats.effect.IO
import org.http4s.HttpRoutes
import services.blueprint.api.DiagnoseBlueprintMessage
import services.blueprint.objects.Diagnosis
import services.blueprint.objects.apiTypes.DiagnoseRequest
import services.registry.objects.Catalog
import services.system.routes.ApiRoutes

object BlueprintRoutes:
  def apply(catalog: Catalog): HttpRoutes[IO] =
    ApiRoutes.post[DiagnoseBlueprintMessage, DiagnoseRequest, Diagnosis](DiagnoseBlueprintMessage(_, catalog))
