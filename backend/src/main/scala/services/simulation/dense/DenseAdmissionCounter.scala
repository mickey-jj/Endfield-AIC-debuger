package services.simulation.dense

import io.circe.Codec

final case class DenseAdmissionCounter(
    count: Int = 0,
    windowCount: Int = 0,
    windowStart: Int = 1,
    pastWindowCounts: Vector[Int] = Vector.empty,
    movedTicks: Vector[Int] = Vector.empty
)

object DenseAdmissionCounter:
  val empty: DenseAdmissionCounter = DenseAdmissionCounter()

  given codec: Codec.AsObject[DenseAdmissionCounter] =
    DenseAdmissionCodecs.counter
