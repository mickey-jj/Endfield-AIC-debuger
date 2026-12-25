package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** dirtyDeviceIndexes 和 dirtyEnvironmentChannels 是本次调用产生的增量。
  * 两个索引集合均以升序 Vector 输出，便于 JSON 差分。
  */
final case class DenseRecipeTickResult(
    state: DenseRecipeState,
    signals: DenseRecipeSignals,
    events: Vector[DenseRecipeEvent],
    dirtyDeviceIndexes: Vector[Int],
    dirtyEnvironmentChannels: Vector[Int],
    randomValuesConsumed: Int,
    signalUpdatesConsumed: Int
):
  /** 在同一帧内继续调用其他加工阶段。
    * 可以在返回值上 copy，插入外部物流、电力或环境结算结果。
    */
  def nextInput(
      previous: DenseRecipeTickInput
  ): DenseRecipeTickInput =
    previous.copy(
      state = state,
      signals = signals,
      randomValues = previous.randomValues.drop(randomValuesConsumed),
      signalsAfterTransitions =
        previous.signalsAfterTransitions.drop(signalUpdatesConsumed)
    )

object DenseRecipeTickResult:
  given Codec.AsObject[DenseRecipeTickResult] =
    deriveCodec[DenseRecipeTickResult]
