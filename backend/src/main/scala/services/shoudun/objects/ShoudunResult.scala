package services.shoudun.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec

final case class ShoudunResult(
  seconds: Int,
  filled: Map[String, Int],
  stock: Map[String, Int],
  used: Map[String, Int],
  cycles: Map[String, Int],
  clears: List[Int],
  discarded: Map[String, Int],
  buffered: Map[String, Int],
  blockedSeconds: Int
)

object ShoudunResult:
  given Codec.AsObject[ShoudunResult] = deriveCodec
