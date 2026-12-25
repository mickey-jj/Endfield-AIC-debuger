package services.simulation.dense

import io.circe.Codec
import io.circe.Json
import io.circe.generic.semiauto.deriveCodec

/** 独立加工阶段输入，不依赖 DenseTransportInput。
  *
  * slotStorage、slotNodeIndexes、slotLocks、slotDomains、
  * slotIgnoreStock、slotCapacities 按 slotIndex 索引。
  *
  * slotCapacityGroups 和 storageComponent 按 storageIndex 索引。
  * capacityGroupStorage 和 components 的成员均为 storageIndex。
  *
  * warehouseSlots 按 itemIndex 索引，-1 表示没有对应仓库槽。
  * warehouseCapacities 按 slotIndex 索引，可以传空 Vector。
  * None 表示没有仓库专属容量限制，Some(-1) 表示无限容量，
  * Some(n) 表示已解析的仓库容量。
  * slotCapacities 中的 -1 同样表示无限容量。
  *
  * slotIgnoreStock 必须提供 resolveEffectiveIgnoreStock 的有效结果。
  *
  * deviceSlotIndexes 按 deviceIndex 索引，由 harness 从上游布局提取。
  * 每个设备依次遍历 deviceNodeOffsets、deviceNodeIndexes，
  * 再依次遍历 nodeSlotOffsets、nodeSlotIndexes，得到有序 slotIndex。
  * 保留共享 storage 的槽别名，提交时按 storageIndex 首次出现去重。
  * 空的设备槽序列表示设备确实没有槽。
  * 未提供布局时，仅在实际执行 warehouseSubmit 时返回 Left。
  *
  * startChannelIndexes 为实际执行顺序，空 Vector 表示本阶段不启动通道。
  * 常规拓扑可以使用 DenseRecipeChannel.startOrder 生成。
  *
  * randomValues 按上游 recipeRandom.next() 的调用顺序注入 [0, 1) 样本。
  *
  * signalsAfterTransitions 按成功开工或完成的先后顺序消费。
  * 耗尽后保持最后一份外部条件。
  * 推进进度和输出阻塞不会消费条件快照。
  *
  * environment 为 None 时沿用外部 environmentSatisfied。
  * environment 为 Some 时由 Scala 通道运行状态和设备电力计算覆盖，
  * 初始及后续信号中的 environmentSatisfied 均可省略。
  * providerDemand 始终保留为外部状态机的需求输入。
  *
  * regionalDepositsEnabled 为 true 时，仓库直接输出和设备库存提交
  * 生成区域存入事件，不修改对应仓库库存。
  * 区域库存系统由外层 kernel 处理。
  *
  * deriveConsumptionAuthorization 为 false 时使用注入的消耗许可。
  * 连续运行时设为 true，根据实际消耗通道状态判定许可。
  * 开工阶段逐通道重新判定，推进阶段每个设备首次访问时锁存一次。
  */
final case class DenseRecipeTickInput(
    tick: Int,
    standardTickRate: Int,
    channels: Vector[DenseRecipeChannel],
    startChannelIndexes: Vector[Int],
    state: DenseRecipeState,
    signals: DenseRecipeSignals,
    slotStorage: Vector[Int],
    slotNodeIndexes: Vector[Int],
    slotLocks: Vector[Int],
    slotDomains: Vector[Int],
    itemDomains: Vector[Int],
    slotCapacityGroups: Vector[Int],
    capacityGroupStorage: Vector[Vector[Int]],
    capacityGroupLimits: Vector[Int],
    warehouseSlots: Vector[Int],
    components: Vector[Vector[Int]],
    storageComponent: Vector[Int],
    slotIgnoreStock: Vector[Boolean],
    slotCapacities: Vector[Int],
    warehouseCapacities: Vector[Option[Int]] = Vector.empty,
    randomValues: Vector[Double] = Vector.empty,
    signalsAfterTransitions: Vector[DenseRecipeSignals] = Vector.empty,
    regionalDepositsEnabled: Boolean = false,
    deviceSlotIndexes: Option[Vector[Vector[Int]]] = None,
    environment: Option[DenseRecipeEnvironment] = None,
    deriveConsumptionAuthorization: Boolean = false
):
  /** 仅索引静态拓扑，不缓存运行状态或许可结果。 */
  private[dense] lazy val consumptionChannelsByDevice
      : Map[Int, Vector[DenseRecipeChannel]] =
    channels.filter(_.consumptionChannel).groupBy(_.deviceIndex)

object DenseRecipeTickInput:
  private val derivedCodec: Codec.AsObject[DenseRecipeTickInput] =
    deriveCodec[DenseRecipeTickInput]

  /** 兼容未提供 deriveConsumptionAuthorization 的已有输入。 */
  given Codec.AsObject[DenseRecipeTickInput] =
    Codec.AsObject.from(
      derivedCodec.prepare { cursor =>
        cursor.withFocus(
          _.mapObject { fields =>
            if fields.contains("deriveConsumptionAuthorization") then
              fields
            else
              fields.add(
                "deriveConsumptionAuthorization",
                Json.fromBoolean(false)
              )
          }
        )
      },
      derivedCodec
    )
