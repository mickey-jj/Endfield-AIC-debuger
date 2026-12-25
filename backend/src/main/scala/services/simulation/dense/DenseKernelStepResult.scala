package services.simulation.dense

import io.circe.{Decoder, Encoder}

/** 一拍的执行结果。
  *
  * tick 为本次已经执行的模拟拍号。
  * state 为下一拍可直接使用的完整状态。
  * transport 为外部传送阶段结束时的原始结果。
  * recipe 为三个加工阶段按执行顺序合并后的结果。
  *
  * settleWaiting 和 startIdle 可能继续修改库存。
  * 拍末库存以 state.transport.storage 和 recipe.state.storage 为准。
  */
final case class DenseKernelStepResult(
    tick: Int,
    state: DenseKernelState,
    transport: DenseTransportResult,
    recipe: DenseRecipeTickResult
)

object DenseKernelStepResult:
  given Decoder[DenseKernelStepResult] =
    Decoder.forProduct4(
      "tick",
      "state",
      "transport",
      "recipe"
    )(DenseKernelStepResult.apply)

  given Encoder.AsObject[DenseKernelStepResult] =
    Encoder.forProduct4(
      "tick",
      "state",
      "transport",
      "recipe"
    )((result: DenseKernelStepResult) =>
      (
        result.tick,
        result.state,
        result.transport,
        result.recipe
      )
    )
