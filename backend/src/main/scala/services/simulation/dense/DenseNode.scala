package services.simulation.dense

import io.circe.{Decoder, Encoder}

final case class DenseNode(
    slots: Vector[Int],
    warehouseSink: Boolean
)

object DenseNode:
  given Decoder[DenseNode] =
    Decoder.forProduct2(
      "slots",
      "warehouseSink"
    )(DenseNode.apply)

  given Encoder.AsObject[DenseNode] =
    Encoder.forProduct2(
      "slots",
      "warehouseSink"
    )((n: DenseNode) => (n.slots, n.warehouseSink))
