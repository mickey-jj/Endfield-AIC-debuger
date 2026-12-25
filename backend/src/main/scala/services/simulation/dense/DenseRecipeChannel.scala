package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 通道索引必须等于其在 channels 中的位置。
  * candidates 的顺序是确定性选择顺序，也是运行时配方索引顺序。
  * productSlotIndexes 必须保留上游节点及槽位的遍历顺序。
  */
final case class DenseRecipeChannel(
    index: Int,
    deviceIndex: Int,
    channelId: String,
    startPolicy: DenseStartPolicy,
    ingredientSlotIndexes: Vector[Int],
    productSlotIndexes: Vector[Int],
    candidates: Vector[DenseRecipeProgram],
    producer: Boolean = false,
    consumptionChannel: Boolean = false,
    projectionChannel: Boolean = false,
    transportPeriodTicks: Int = 0
):
  def hasProbabilityCandidates: Boolean =
    candidates.exists(_.probability.isDefined)

  def providesEnvironment: Boolean =
    candidates.exists(_.environmentProviderIndex >= 0)

object DenseRecipeChannel:
  export DenseStartPolicy.{Automatic, State, EnvironmentDemand}

  given Codec.AsObject[DenseRecipeChannel] =
    deriveCodec[DenseRecipeChannel]

  /** 消耗通道、环境提供通道、普通通道依次开工。
    * 同一优先级保留编译后的通道原顺序。
    */
  def startOrder(
      channels: Vector[DenseRecipeChannel]
  ): Vector[Int] =
    channels.indices.toVector.sortBy { index =>
      val channel = channels(index)
      val priority =
        if channel.consumptionChannel then 0
        else if channel.providesEnvironment then 1
        else 2

      (priority, index)
    }

  /** 对应上游 collectChannelSlotIndexes 的共享存储去重。
    * 参数为拓扑已经解析出的合法槽位索引。
    */
  def distinctStorageSlots(
      slotIndexes: Vector[Int],
      slotStorage: Vector[Int]
  ): Vector[Int] =
    slotIndexes.distinctBy(slotIndex => slotStorage(slotIndex))
