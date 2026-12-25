package services.simulation.dense

import io.circe.{Codec, Json}

/**
 * 有向物理连接。acceptRules 按源端口、目标端口顺序保留 AND 两侧。
 * 不需要物品目录即可比较物理连接，当前阶段不求值过滤条件。
 */
final case class CompiledSimulationPhysicalConnection(
    id: String,
    sourceDeviceId: String,
    targetDeviceId: String,
    sourcePortId: String,
    targetPortId: String,
    sourceCell: GridPoint,
    targetCell: GridPoint,
    direction: GridEdge,
    isPipe: Boolean,
    acceptRules: Vector[Json]
) derives Codec.AsObject
