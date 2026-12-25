package services.simulation.dense

import io.circe.{Decoder, Encoder}

final case class DenseStorage(
    item: Int,
    count: Int,
    reserved: Int
)

object DenseStorage:
  given Decoder[DenseStorage] =
    Decoder.forProduct3(
      "item",
      "count",
      "reserved"
    )(DenseStorage.apply)

  given Encoder.AsObject[DenseStorage] =
    Encoder.forProduct3(
      "item",
      "count",
      "reserved"
    )((s: DenseStorage) => (s.item, s.count, s.reserved))
