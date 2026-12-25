package services.simulation.dense

import io.circe.{Codec, Json}
import io.circe.generic.semiauto.deriveCodec

/**
 * 已编译的作弊产物源声明。
 *
 * slotId 指向供货槽位视图，configuredItemId 为 None 表示上游未指定物品，
 * itemsPerMinute 为每个供货周期尝试写入的数量。
 */
final case class DenseCheatSource(
    slotId: String,
    configuredItemId: Option[String],
    itemsPerMinute: Int,
    limit: Int
)

object DenseCheatSource:

  given Codec.AsObject[DenseCheatSource] = deriveCodec[DenseCheatSource]

  val StorageGroupId: String = "infinite_output_buffer"

  val RateConfigKey: String = "cheatSource.itemsPerMinute"

  val BatchSeconds: Int = 60

  private val maxItemsPerMinuteByDefinitionId: Map[String, Int] = Map(
    "cheat_infinite_solid" -> 120,
    "cheat_infinite_liquid" -> 480,
    "cheat_infinite_gas" -> 480
  )

  final case class Compiled(
      slots: Vector[CompiledStorageSlot],
      source: Option[DenseCheatSource]
  )

  def limit(definitionId: String): Option[Int] =
    maxItemsPerMinuteByDefinitionId.get(definitionId)

  /** 上游 resolveCheatSourceBatchSize：有限数值按上限截断，最小为 1。 */
  def resolveBatchSize(configured: Option[Json], limit: Int): Int =
    configured
      .flatMap(_.asNumber)
      .flatMap(_.toBigDecimal)
      .map(value => math.max(1, math.min(limit, value.toBigInt.toInt)))
      .getOrElse(limit)

  /**
   * 上游 shared/cheat-source.ts 的固定规则。
   *
   * 作弊产物源在编译期改写自身供货槽位：容量取批量上限，
   * 取消锁定、初始物品、初始库存和无限标志，真实库存从首批供货开始。
   *
   * configuredItemId 保留上游「配置为 null 时不指定物品」的语义，
   * 实际物品由装配阶段按槽位域和物品域判定。
   */
  def compile(
      entity: WorldEntity,
      definition: EntityDefinition,
      slots: Vector[CompiledStorageSlot]
  ): Compiled =
    limit(definition.id) match
      case None => Compiled(slots, None)

      case Some(sourceLimit) =>
        val groupIndex =
          definition.storageSlotGroups.indexWhere(_.id == StorageGroupId)
        val slotIndex =
          slots.indexWhere(_.storageSlotGroupDefinitionId == StorageGroupId)

        if slotIndex < 0 then Compiled(slots, None)
        else
          val sourceSlot = slots(slotIndex)
          val itemPath =
            s"storageSlotGroups[$groupIndex].slots[0].initialItemType"
          val configured = entity.config(itemPath)

          val configuredItemId =
            if configured.contains(Json.Null) then None
            else sourceSlot.definition.initialItemType

          val rewritten = sourceSlot.copy(
            definition = sourceSlot.definition.copy(
              capacity = sourceLimit.toLong,
              lock = None,
              initialItemType = None,
              initialCount = 0L,
              ignoreStock = false
            )
          )

          val source = DenseCheatSource(
            slotId = sourceSlot.id,
            configuredItemId = configuredItemId,
            itemsPerMinute = resolveBatchSize(
              entity.config(RateConfigKey),
              sourceLimit
            ),
            limit = sourceLimit
          )

          Compiled(slots.updated(slotIndex, rewritten), Some(source))
