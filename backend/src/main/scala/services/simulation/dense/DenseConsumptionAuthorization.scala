package services.simulation.dense

import scala.annotation.tailrec

/** 对应上游 isDeviceConsumptionAuthorized。
  *
  * 没有消耗通道的设备默认获得许可。
  * 存在消耗通道时，至少一个自身消耗通道处于 Running 才获得许可。
  * Idle 和 WaitingOutput 均不提供许可。
  */
object DenseConsumptionAuthorization:

  def allowed(
      channels: Vector[DenseRecipeChannel],
      state: DenseRecipeState,
      deviceIndex: Int
  ): Boolean =
    @tailrec
    def loop(
        offset: Int,
        hasConsumptionChannel: Boolean
    ): Boolean =
      if offset >= channels.size then
        !hasConsumptionChannel
      else
        val channel = channels(offset)

        if channel.deviceIndex != deviceIndex ||
            !channel.consumptionChannel
        then
          loop(offset + 1, hasConsumptionChannel)
        else if state.channelStates(channel.index).isRunning then
          true
        else
          loop(offset + 1, true)

    loop(0, false)

  /** 只复用静态通道索引，每次判定均读取调用方提供的当前状态。 */
  private[dense] def resolve(
      input: DenseRecipeTickInput,
      state: DenseRecipeState,
      signals: DenseRecipeSignals,
      deviceIndex: Int
  ): Boolean =
    if input.deriveConsumptionAuthorization then
      allowed(
        input.consumptionChannelsByDevice.getOrElse(
          deviceIndex,
          Vector.empty
        ),
        state,
        deviceIndex
      )
    else
      signals.devices(deviceIndex).consumptionAuthorized
