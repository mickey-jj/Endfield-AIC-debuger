package services.simulation.dense

import io.circe.Codec

/** 固定版上游、单基地、未启用限时活动。周期单位为物理拍。 */
final case class DenseNativeRouteRules(
    devicePeriods: Map[String, Int],
    conditionalSinkGroups: Map[String, Set[String]],
    warehouseSinkDefinitionIds: Set[String],
    strictLogisticsDefinitionIds: Set[String],
    infiniteItems: Set[String]
) derives Codec.AsObject
