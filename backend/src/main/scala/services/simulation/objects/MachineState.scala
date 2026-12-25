package services.simulation.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.EnumCodec

enum MachineState:
  case Idle, Running, MissingInput, OutputBlocked, PausedPower, PausedActivation, AwaitingEvidence, Disabled, Cleared

object MachineState:
  given Encoder[MachineState] = EnumCodec.encoder
  given Decoder[MachineState] = EnumCodec.decoder(values)
