package services.simulation.dense

import io.circe.Codec

final case class DenseAdmissionRule(
    device: Int,
    item: Int,
    limit: Int,
    perWindowLimit: Int,
    windowSeconds: Int,
    directDeposit: Boolean,
    storageIndexes: Vector[Int]
):
  private[dense] val uniqueStorageIndexes: Vector[Int] =
    storageIndexes.distinct

object DenseAdmissionRule:
  given codec: Codec.AsObject[DenseAdmissionRule] =
    DenseAdmissionCodecs.rule
