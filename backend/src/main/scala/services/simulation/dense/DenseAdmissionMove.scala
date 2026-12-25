package services.simulation.dense

import io.circe.Codec

/** 已由主仲裁确认的一次单件移动。
  *
  * source 和 target 均为准入口索引，-1 表示不存在对应准入口。
  * 同一索引可以同时出现在两端，结算时保留两次独立更新。
  */
final case class DenseAdmissionMove(
    source: Int,
    target: Int
)

object DenseAdmissionMove:
  given codec: Codec.AsObject[DenseAdmissionMove] =
    DenseAdmissionCodecs.move
