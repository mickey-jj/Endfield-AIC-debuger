package services.simulation.dense

import io.circe.Codec

final case class DenseAdmissionSnapshot(
    portId: String,
    portGroupId: String,
    portDefinitionId: String,
    itemId: Option[String],
    limit: Option[Int],
    count: Int,
    perMinuteLimit: Option[Int],
    rateWindowCount: Int,
    pastWindowCounts: Vector[Int],
    moveTicks: Vector[Int]
)

object DenseAdmissionSnapshot:
  given codec: Codec.AsObject[DenseAdmissionSnapshot] =
    DenseAdmissionCodecs.snapshot
