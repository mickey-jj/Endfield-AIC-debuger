package services.simulation.dense

import io.circe.{Decoder, Encoder}

/** 单笔物理搬运，数量恒为 1。
  *
  * edge 为输入 edges 中的原始索引。
  * source 和 target 为槽位视图索引，不是底层储藏索引。
  */
final case class DenseMovement(
    edge: Int,
    source: Int,
    target: Int,
    item: Int
)

object DenseMovement:
  given Decoder[DenseMovement] =
    Decoder.forProduct4(
      "edge",
      "source",
      "target",
      "item"
    )(DenseMovement.apply)

  given Encoder.AsObject[DenseMovement] =
    Encoder.forProduct4(
      "edge",
      "source",
      "target",
      "item"
    )((m: DenseMovement) =>
      (m.edge, m.source, m.target, m.item)
    )
