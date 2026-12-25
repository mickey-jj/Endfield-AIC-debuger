package services.system.objects

import io.circe.{Decoder, Encoder}

object EnumCodec:
  def encoder[A <: scala.reflect.Enum]: Encoder[A] = Encoder.encodeString.contramap(_.toString)
  def decoder[A <: scala.reflect.Enum](values: Array[A]): Decoder[A] =
    Decoder.decodeString.emap(raw => values.find(_.toString == raw).toRight(s"Unsupported value: $raw"))
