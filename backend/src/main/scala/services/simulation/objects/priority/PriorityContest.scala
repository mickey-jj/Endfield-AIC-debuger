package services.simulation.objects.priority

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

/** 同一设备、方向、介质和竞争资源的一组端口，顺序由外部编译确定。 */
final case class PriorityContest(
    definitionId: String,
    isInput: Boolean,
    ports: Vector[PriorityPort],
    customEnabled: Boolean = false
):
  require(ports.forall(_.id.trim.nonEmpty), "端口 ID 不能为空")
  require(ports.map(_.id).distinct.size == ports.size, "竞争资源内端口 ID 重复")

object PriorityContest:
  given Codec[PriorityContest] = deriveCodec[PriorityContest]
