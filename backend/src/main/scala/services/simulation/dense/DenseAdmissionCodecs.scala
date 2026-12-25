package services.simulation.dense

import io.circe.{Codec, Decoder, Encoder}

/** 仅依赖 Circe Core。
  *
  * 各交换类型通过 companion 暴露 given，具体字段映射集中于此。
  */
object DenseAdmissionCodecs:
  def rule: Codec.AsObject[DenseAdmissionRule] =
    Codec.AsObject.from(
      Decoder.forProduct7(
        "device",
        "item",
        "limit",
        "perWindowLimit",
        "windowSeconds",
        "directDeposit",
        "storageIndexes"
      )(DenseAdmissionRule.apply),
      Encoder.forProduct7(
        "device",
        "item",
        "limit",
        "perWindowLimit",
        "windowSeconds",
        "directDeposit",
        "storageIndexes"
      ) { (value: DenseAdmissionRule) =>
        (
          value.device,
          value.item,
          value.limit,
          value.perWindowLimit,
          value.windowSeconds,
          value.directDeposit,
          value.storageIndexes
        )
      }
    )

  def counter: Codec.AsObject[DenseAdmissionCounter] =
    Codec.AsObject.from(
      Decoder.forProduct5(
        "count",
        "windowCount",
        "windowStart",
        "pastWindowCounts",
        "movedTicks"
      )(DenseAdmissionCounter.apply),
      Encoder.forProduct5(
        "count",
        "windowCount",
        "windowStart",
        "pastWindowCounts",
        "movedTicks"
      ) { (value: DenseAdmissionCounter) =>
        (
          value.count,
          value.windowCount,
          value.windowStart,
          value.pastWindowCounts,
          value.movedTicks
        )
      }
    )

  def move: Codec.AsObject[DenseAdmissionMove] =
    Codec.AsObject.from(
      Decoder.forProduct2(
        "source",
        "target"
      )(DenseAdmissionMove.apply),
      Encoder.forProduct2(
        "source",
        "target"
      ) { (value: DenseAdmissionMove) =>
        (value.source, value.target)
      }
    )

  def input: Codec.AsObject[DenseAdmissionInput] =
    Codec.AsObject.from(
      Decoder.forProduct5(
        "rules",
        "counters",
        "tick",
        "ticksPerSecond",
        "moves"
      )(DenseAdmissionInput.apply),
      Encoder.forProduct5(
        "rules",
        "counters",
        "tick",
        "ticksPerSecond",
        "moves"
      ) { (value: DenseAdmissionInput) =>
        (
          value.rules,
          value.counters,
          value.tick,
          value.ticksPerSecond,
          value.moves
        )
      }
    )

  def output: Codec.AsObject[DenseAdmissionOutput] =
    Codec.AsObject.from(
      Decoder.forProduct3(
        "counters",
        "dirtyDevices",
        "incrementedPorts"
      )(DenseAdmissionOutput.apply),
      Encoder.forProduct3(
        "counters",
        "dirtyDevices",
        "incrementedPorts"
      ) { (value: DenseAdmissionOutput) =>
        (
          value.counters,
          value.dirtyDevices,
          value.incrementedPorts
        )
      }
    )

  def port: Codec.AsObject[DenseAdmissionPort] =
    Codec.AsObject.from(
      Decoder.forProduct5(
        "portId",
        "portGroupId",
        "portDefinitionId",
        "itemId",
        "perMinuteLimit"
      )(DenseAdmissionPort.apply),
      Encoder.forProduct5(
        "portId",
        "portGroupId",
        "portDefinitionId",
        "itemId",
        "perMinuteLimit"
      ) { (value: DenseAdmissionPort) =>
        (
          value.portId,
          value.portGroupId,
          value.portDefinitionId,
          value.itemId,
          value.perMinuteLimit
        )
      }
    )

  def snapshot: Codec.AsObject[DenseAdmissionSnapshot] =
    Codec.AsObject.from(
      Decoder.forProduct10(
        "portId",
        "portGroupId",
        "portDefinitionId",
        "itemId",
        "limit",
        "count",
        "perMinuteLimit",
        "rateWindowCount",
        "pastWindowCounts",
        "moveTicks"
      )(DenseAdmissionSnapshot.apply),
      Encoder.forProduct10(
        "portId",
        "portGroupId",
        "portDefinitionId",
        "itemId",
        "limit",
        "count",
        "perMinuteLimit",
        "rateWindowCount",
        "pastWindowCounts",
        "moveTicks"
      ) { (value: DenseAdmissionSnapshot) =>
        (
          value.portId,
          value.portGroupId,
          value.portDefinitionId,
          value.itemId,
          value.limit,
          value.count,
          value.perMinuteLimit,
          value.rateWindowCount,
          value.pastWindowCounts,
          value.moveTicks
        )
      }
    )
