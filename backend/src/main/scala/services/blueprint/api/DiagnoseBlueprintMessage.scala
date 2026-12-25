package services.blueprint.api

import cats.effect.IO
import java.sql.Connection
import services.blueprint.objects.Diagnosis
import services.blueprint.objects.apiTypes.DiagnoseRequest
import services.blueprint.utils.BlueprintChecks
import services.registry.objects.Catalog
import services.system.api.APIMessage

final case class DiagnoseBlueprintMessage(request: DiagnoseRequest, catalog: Catalog,
    virtualDefinitions: Set[String] = Set.empty) extends APIMessage[Diagnosis]:
  def plan(connection: Option[Connection]): IO[Diagnosis] =
    IO.delay(BlueprintChecks.diagnose(request, catalog, virtualDefinitions))
