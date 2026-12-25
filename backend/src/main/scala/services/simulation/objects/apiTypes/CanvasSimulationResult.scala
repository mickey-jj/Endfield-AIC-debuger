package services.simulation.objects.apiTypes

import io.circe.{Json, Codec}
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.Issue

/**
 * 旧主画布 dense 路径的仿真结果。
 *
 * timeline 是 DenseCanvasReport 的样本投影（dense 原生字段，不复刻旧
 * Trace 语义）；detailFrames 是按 detailStride 保留的完整 dense 帧，
 * 供设备详情页展示槽位、通道配方、准入计数与供电状态。事件在样本粒度
 * 差分，粒度记录在 sampleIntervalMs。
 */
final case class CanvasSimulationResult(
  revision: Int,
  verdict: String,
  issues: List[Issue],
  baseId: String,
  seconds: Int,
  engine: String,
  timeline: List[Json],
  events: List[Json],
  sampleIntervalMs: Long,
  clockMs: Long,
  detailStride: Int,
  detailFrames: List[Json],
  transfers: Long,
  supplyRates: Map[String, Int],
  routeCount: Int,
  assumptions: List[String]
)

object CanvasSimulationResult:
  given Codec.AsObject[CanvasSimulationResult] = deriveCodec
