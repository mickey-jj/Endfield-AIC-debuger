package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 可持久化的加工状态。
  * storage 和 componentItems 可以直接与物流模块交换。
  * 随机样本及其游标属于运行会话，不进入此检查点。
  */
final case class DenseRecipeState(
    storage: Vector[DenseStorage],
    componentItems: Vector[Int],
    channelStates: Vector[DenseRecipeChannelState],
    nextRecipeRunId: Long
)

object DenseRecipeState:
  private given storageCodec: Codec.AsObject[DenseStorage] =
    deriveCodec[DenseStorage]

  given Codec.AsObject[DenseRecipeState] =
    deriveCodec[DenseRecipeState]

  def initial(
      storage: Vector[DenseStorage],
      componentItems: Vector[Int],
      channelCount: Int,
      nextRecipeRunId: Long = 1L
  ): DenseRecipeState =
    DenseRecipeState(
      storage = storage,
      componentItems = componentItems,
      channelStates = Vector.fill(channelCount)(
        DenseRecipeChannelState.idle()
      ),
      nextRecipeRunId = nextRecipeRunId
    )
