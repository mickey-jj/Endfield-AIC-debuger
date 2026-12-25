package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 初始拓扑中已编译的批量供货源。
  *
  * slot 为槽位视图索引，item 为物品字典索引。
  * itemsPerMinute 为每个供货周期尝试写入的数量。
  */
final case class DenseBatchSource(
    slot: Int,
    item: Int,
    itemsPerMinute: Int
)

object DenseBatchSource:
  given Codec.AsObject[DenseBatchSource] =
    deriveCodec[DenseBatchSource]
