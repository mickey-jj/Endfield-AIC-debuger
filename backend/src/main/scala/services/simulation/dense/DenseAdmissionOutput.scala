package services.simulation.dense

import io.circe.Codec

/** incrementedPorts 保留所有实际递增的准入口索引及重复次数。
  *
  * dirtyDevices 同时包含窗口切换和移动计数产生的脏设备。
  */
final case class DenseAdmissionOutput(
    counters: Vector[DenseAdmissionCounter],
    dirtyDevices: Set[Int] = Set.empty,
    incrementedPorts: Vector[Int] = Vector.empty
)

object DenseAdmissionOutput:
  given codec: Codec.AsObject[DenseAdmissionOutput] =
    DenseAdmissionCodecs.output
