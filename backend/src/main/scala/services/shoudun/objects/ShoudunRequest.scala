package services.shoudun.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class ShoudunRequest(
  seconds: Int,
  stock: Map[String, Int],
  infinite: List[String],
  water: Boolean,
  acid: Boolean,
  groups: List[List[String]],
  autoClear: Boolean
)

object ShoudunRequest:
  private val base: Codec.AsObject[ShoudunRequest] = deriveCodec
  private val fields = Set("seconds", "stock", "infinite", "water", "acid", "groups", "autoClear")
  given Codec.AsObject[ShoudunRequest] = Codec.AsObject.from(
    base.validate(cursor => cursor.keys.exists(_.toSet == fields), "首墩仿真请求字段不匹配。"), base
  )
