package services.simulation.dense

import io.circe.Codec
import io.circe.Json
import io.circe.generic.semiauto.deriveCodec

/** 加工阶段使用的当前条件。
  *
  * devices 按 deviceIndex 索引。
  * requestedRecipeIndexes 按 channelIndex 索引，-1 表示无状态触发。
  *
  * environmentSatisfied 按 channelIndex、recipeIndex 两级索引。
  * 提供 DenseRecipeTickInput.environment 时允许省略该字段，
  * kernel 根据当前运行状态生成判定矩阵并写入返回信号。
  * 未提供编译环境时仍由原有输入校验检查矩阵维度。
  *
  * providerDemand 按 environmentProviderIndex 索引，0 表示无需求。
  * 需求由外部状态机维护，环境覆盖刷新不会修改该字段。
  *
  * wholeSecondTick 可直接注入上游整秒判定。
  * 未提供时使用 tick % standardTickRate == 0。
  */
final case class DenseRecipeSignals(
    devices: Vector[DenseRecipeDeviceSignals],
    requestedRecipeIndexes: Vector[Int],
    environmentSatisfied: Vector[Vector[Boolean]] = Vector.empty,
    providerDemand: Vector[Int],
    wholeSecondTick: Option[Boolean] = None
)

object DenseRecipeSignals:

  private val derived: Codec.AsObject[DenseRecipeSignals] =
    deriveCodec[DenseRecipeSignals]

  given Codec.AsObject[DenseRecipeSignals] =
    Codec.AsObject.from(
      derived.prepare { cursor =>
        cursor.withFocus { json =>
          json.mapObject { fields =>
            if fields.contains("environmentSatisfied") then fields
            else
              fields.add(
                "environmentSatisfied",
                Json.fromValues(Vector.empty[Json])
              )
          }
        }
      },
      derived
    )

  /** 适用于没有电力、环境和状态机限制的独立测试。 */
  def enabled(
      channels: Vector[DenseRecipeChannel],
      deviceCount: Int,
      providerCount: Int = 0
  ): DenseRecipeSignals =
    DenseRecipeSignals(
      devices = Vector.fill(deviceCount)(
        DenseRecipeDeviceSignals.enabled
      ),
      requestedRecipeIndexes = Vector.fill(channels.size)(-1),
      environmentSatisfied = channels.map(channel =>
        Vector.fill(channel.candidates.size)(true)
      ),
      providerDemand = Vector.fill(providerCount)(1),
      wholeSecondTick = None
    )
