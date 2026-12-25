package services.simulation.dense

import io.circe.{Codec, Decoder, Encoder}

private[dense] enum DenseTransitionKind(val key: String):
  case Elapsed extends DenseTransitionKind("elapsed")
  case Completed extends DenseTransitionKind("recipe-completed")

private[dense] object DenseTransitionKind:
  given Codec[DenseTransitionKind] = Codec.from(
    Decoder.decodeString.emap(key => values.find(_.key == key).toRight(s"未知迁移条件 $key")),
    Encoder.encodeString.contramap(_.key)
  )
