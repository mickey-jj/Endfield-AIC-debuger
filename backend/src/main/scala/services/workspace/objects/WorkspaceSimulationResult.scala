package services.workspace.objects

import io.circe.{Codec, HCursor, Json}
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.{Issue, Verdict, Warehouse}
import services.simulation.objects.FlowSample

final case class WorkspaceSimulationResult(
  revision: Int,
  ruleVersion: String,
  verdict: Verdict,
  seconds: Int,
  bases: List[BaseSimulationReport],
  globalProducedPerMin: Map[String, Double],
  globalConsumedPerMin: Map[String, Double],
  globalNetPerMin: Map[String, Double],
  totalPowerLoadKw: Int,
  totalPowerGenKw: Int,
  finalWarehouse: Warehouse,
  warehouseTimeline: List[FlowSample],
  bottlenecks: List[WorkspaceBottleneck],
  globalIssues: List[Issue],
  bottleneckCount: Long,
  bottlenecksTruncated: Boolean
)

object WorkspaceSimulationResult:
  private val derived: Codec.AsObject[WorkspaceSimulationResult] = deriveCodec
  given Codec.AsObject[WorkspaceSimulationResult] = Codec.AsObject.from(
    (cursor: HCursor) =>
      val normalized = cursor.withFocus(_.mapObject { obj =>
        val issues = if obj.contains("globalIssues") then obj else obj.add("globalIssues", Json.arr())
        val counted = if issues.contains("bottleneckCount") then issues else
          issues.add("bottleneckCount", Json.fromInt(issues("bottlenecks").flatMap(_.asArray).fold(0)(_.size)))
        if counted.contains("bottlenecksTruncated") then counted else counted.add("bottlenecksTruncated", Json.False)
      })
      derived.tryDecode(normalized),
    derived
  )
