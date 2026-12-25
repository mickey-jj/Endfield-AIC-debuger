package services.workspace.api

import cats.effect.IO
import java.sql.Connection
import services.registry.objects.Catalog
import services.simulation.dense.{DenseCanvasMapping, DenseCanvasReport}
import services.system.api.APIMessage
import services.workspace.objects.{WorkspaceRequest, WorkspaceSimulationResult}
import services.workspace.utils.WorkspaceSimulation

/** 工作区仿真入口：多基地按序进入 dense 内核，共享仓增量结转。 */
final case class SimulateWorkspaceMessage(request: WorkspaceRequest, catalog: Catalog)
    extends APIMessage[WorkspaceSimulationResult]:
  def plan(connection: Option[Connection]): IO[WorkspaceSimulationResult] =
    for
      denseJson <- DenseCanvasReport.catalog
      mapping = DenseCanvasMapping.derive(catalog, denseJson)
      outcome <- WorkspaceSimulation.simulate(request, catalog, denseJson, mapping).attempt
      result <- outcome.fold(
        failure =>
          val detail = Option(failure.getMessage).filterNot(_.isBlank)
            .getOrElse(failure.getClass.getSimpleName)
          IO.pure(WorkspaceSimulation.rejectedResult(request, catalog, s"dense 工作区仿真失败：$detail")),
        IO.pure)
    yield result
