package services.simulation.dense

import io.circe.Codec
import scala.collection.immutable.Vector

/**
 * 旧主画布上的一条有向物流路径。
 *
 * origin 和 destination 分别是前后设备的端口所在格。
 * cells 按物流方向排列，仅包含实际占用的传送格。
 * pipe 为 true 表示管路，为 false 表示物品传送带。
 */
final case class DenseLegacyRouteCells(
    routeId: String,
    pipe: Boolean,
    origin: GridPoint,
    destination: GridPoint,
    cells: Vector[GridPoint]
) derives Codec.AsObject
