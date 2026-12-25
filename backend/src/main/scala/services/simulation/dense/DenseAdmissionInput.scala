package services.simulation.dense

import io.circe.Codec

/** 单个 tick 的准入口结算输入。
  *
  * rules 与 counters 使用相同的准入口排列顺序。
  * moves 按主仲裁实际提交的先后顺序排列。
  */
final case class DenseAdmissionInput(
    rules: Vector[DenseAdmissionRule],
    counters: Vector[DenseAdmissionCounter],
    tick: Int,
    ticksPerSecond: Int,
    moves: Vector[DenseAdmissionMove] = Vector.empty
)

object DenseAdmissionInput:
  given codec: Codec.AsObject[DenseAdmissionInput] =
    DenseAdmissionCodecs.input
