package services.simulation.dense

import io.circe.Codec

/**
 * 运输格记录物理端口与所属存储组。
 * 交叉设备的不同存储组保持独立，不生成推测的内部转发连接。
 */
final case class CompiledTransportCell(
    id: String,
    deviceId: String,
    definitionId: String,
    position: GridPoint,
    isPipe: Boolean,
    inputPortIds: Vector[String],
    outputPortIds: Vector[String],
    storageSlotGroupIds: Vector[String]
) derives Codec.AsObject
