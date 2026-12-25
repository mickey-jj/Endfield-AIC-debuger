package services.simulation.dense

import io.circe.Codec

/**
 * 同一坐标的占用者按 entityOrder 排列。
 * 缺少上游 placementBehaviors 的完整规则，因此保留全部重叠事实，
 * 不使用后写覆盖，也不自行推断跨层放置是否合法。
 */
final case class CompiledOccupiedCell(
    position: GridPoint,
    deviceIds: Vector[String]
) derives Codec.AsObject:
  def overlaps: Boolean = deviceIds.size > 1
