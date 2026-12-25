package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** None 对应上游空闲通道的 null。
  * immediate-consume 运行期间 reservations 为 Some(Vector.empty)。
  * 完成后保留最后一次 runId，与上游 channelRunIds 一致。
  */
final case class DenseRecipeChannelState(
    state: String,
    recipeIndex: Int,
    progressTicks: Int,
    runId: Long,
    reservations: Option[Vector[DenseRecipeReservation]],
    inputItems: Option[Vector[DenseRecipeItemAmount]]
):
  def isIdle: Boolean =
    state == DenseRecipeChannelState.Idle

  def isRunning: Boolean =
    state == DenseRecipeChannelState.Running

  def isWaitingOutput: Boolean =
    state == DenseRecipeChannelState.WaitingOutput

object DenseRecipeChannelState:
  val Idle: String = "idle"
  val Running: String = "running"
  val WaitingOutput: String = "waiting-output"

  given Codec.AsObject[DenseRecipeChannelState] =
    deriveCodec[DenseRecipeChannelState]

  def idle(runId: Long = 0L): DenseRecipeChannelState =
    DenseRecipeChannelState(
      state = Idle,
      recipeIndex = -1,
      progressTicks = 0,
      runId = runId,
      reservations = None,
      inputItems = None
    )
