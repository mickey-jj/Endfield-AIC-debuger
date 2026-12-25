package services.simulation.dense

import io.circe.{Decoder, Encoder}

/** normalize 后的拍初准入计数器快照。
  *
  * 本拍已经发生的搬运增量由 DenseTransportAdmission 重建。
  */
final case class DenseTransportAdmissionCounter(
    count: Int,
    windowCount: Int
)

object DenseTransportAdmissionCounter:

  given Decoder[DenseTransportAdmissionCounter] =
    Decoder.forProduct2(
      "count",
      "windowCount"
    )(DenseTransportAdmissionCounter.apply)

  given Encoder.AsObject[DenseTransportAdmissionCounter] =
    Encoder.forProduct2(
      "count",
      "windowCount"
    )((counter: DenseTransportAdmissionCounter) =>
      (counter.count, counter.windowCount)
    )
