package services.simulation.dense

import io.circe.Codec

/** 快照所需的原始拓扑信息，与规则使用相同的准入口索引。
  *
  * 保留原始 perMinuteLimit，避免从取整后的窗口限额反推。
  */
final case class DenseAdmissionPort(
    portId: String,
    portGroupId: String,
    portDefinitionId: String,
    itemId: Option[String],
    perMinuteLimit: Option[Int]
):
  def snapshotKey: String =
    s"$portGroupId:$portDefinitionId"

object DenseAdmissionPort:
  given codec: Codec.AsObject[DenseAdmissionPort] =
    DenseAdmissionCodecs.port
