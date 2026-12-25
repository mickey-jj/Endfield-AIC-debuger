package services.simulation.dense

import io.circe.{Decoder, Encoder}

final case class DenseTransportResult(
    storage: Vector[DenseStorage],
    cursors: Vector[Int],
    moves: Vector[DenseMovement],
    componentItems: Vector[Int]
)

object DenseTransportResult:
  given Decoder[DenseTransportResult] =
    Decoder.forProduct4(
      "storage",
      "cursors",
      "moves",
      "componentItems"
    )(DenseTransportResult.apply)

  given Encoder.AsObject[DenseTransportResult] =
    Encoder.forProduct4(
      "storage",
      "cursors",
      "moves",
      "componentItems"
    )((r: DenseTransportResult) =>
      (r.storage, r.cursors, r.moves, r.componentItems)
    )
