package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 已执行的一拍及其拍末加工状态、物流移动和路由游标。 */
final case class DenseKernelTraceRow(
    tick: Int,
    state: DenseRecipeState,
    moves: Vector[DenseMovement],
    cursors: Vector[Int]
)

object DenseKernelTraceRow:
  given Codec.AsObject[DenseKernelTraceRow] =
    deriveCodec[DenseKernelTraceRow]

  def fromResult(result: DenseKernelStepResult): DenseKernelTraceRow =
    DenseKernelTraceRow(
      tick = result.tick,
      state = result.recipe.state,
      moves = result.transport.moves,
      cursors = result.state.transport.cursors
    )
