package services.simulation.dense

import io.circe.Codec

/**
 * definition 保存合并蓝图配置后的静态初始声明。
 *
 * canonicalSlotId 指向沿 share-all 有向链接到达的终点槽位。
 * 没有出向别名链接的槽位以自身作为规范槽位。
 * share-cap 不改变规范槽位。
 */
final case class CompiledStorageSlot(
    id: String,
    deviceId: String,
    storageSlotGroupId: String,
    storageSlotGroupDefinitionId: String,
    slotDefinitionId: String,
    declarationOrder: Int,
    definition: StorageSlotDefinition,
    canonicalSlotId: String
) derives Codec.AsObject
