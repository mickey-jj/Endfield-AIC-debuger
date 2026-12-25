package services.simulation.dense

import io.circe.Codec

enum DenseStartPolicy(val key: String):
  case Automatic extends DenseStartPolicy("automatic")
  case State extends DenseStartPolicy("state")
  case EnvironmentDemand extends DenseStartPolicy("environment-demand")

object DenseStartPolicy:
  given Codec[DenseStartPolicy] = Codec.from(
    io.circe.Decoder.decodeString.emap(key =>
      values.find(_.key == key).toRight(s"未知启动策略 $key")
    ),
    io.circe.Encoder.encodeString.contramap(_.key)
  )
