package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 事件严格按照 kernel 的遍历和提交顺序排列。
  *
  * started 携带本次选中的全部输入，包括立即扣除的输入。
  * progressed 携带本帧增加后的进度。
  * blocked 表示进入或保持 waiting-output，库存不发生部分提交。
  * completed 携带实际输出分配，可作为状态机完成回调。
  *
  * warehouseConsumed 和 warehouseProduced 只记录 producer 通道的统计。
  * regionalDeposits 对应区域仓库存入请求。
  */
final case class DenseRecipeEvent(
    kind: String,
    tick: Int,
    deviceIndex: Int,
    channelIndex: Int,
    channelId: String,
    recipeIndex: Int,
    recipeId: String,
    runId: Long,
    progressTicks: Int,
    reservations: Vector[DenseRecipeReservation] = Vector.empty,
    inputItems: Vector[DenseRecipeItemAmount] = Vector.empty,
    placements: Vector[DenseRecipeOutputPlacement] = Vector.empty,
    warehouseConsumed: Vector[DenseRecipeItemAmount] = Vector.empty,
    warehouseProduced: Vector[DenseRecipeItemAmount] = Vector.empty,
    regionalDeposits: Vector[DenseRecipeOutputPlacement] = Vector.empty,
    blockedReason: Option[String] = None
)

object DenseRecipeEvent:
  val Started: String = "started"
  val Progressed: String = "progressed"
  val Blocked: String = "blocked"
  val Completed: String = "completed"

  val TransferPhaseUnavailable: String = "transfer-phase"
  val OutputUnavailable: String = "output-unavailable"

  given Codec.AsObject[DenseRecipeEvent] =
    deriveCodec[DenseRecipeEvent]
