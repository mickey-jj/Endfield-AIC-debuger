package services.simulation.dense

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 已由外层 kernel 解析的设备条件。
  * transferPhase 对应 isDeviceTransferPhase。
  * consumptionAuthorized 对应 isDeviceConsumptionAuthorized。
  */
final case class DenseRecipeDeviceSignals(
    hasPower: Boolean,
    transferPhase: Boolean,
    consumptionAuthorized: Boolean,
    allowDuplicateRecipesAcrossChannels: Boolean = false
)

object DenseRecipeDeviceSignals:
  given Codec.AsObject[DenseRecipeDeviceSignals] =
    deriveCodec[DenseRecipeDeviceSignals]

  val enabled: DenseRecipeDeviceSignals =
    DenseRecipeDeviceSignals(
      hasPower = true,
      transferPhase = true,
      consumptionAuthorized = true,
      allowDuplicateRecipesAcrossChannels = false
    )
