package services.simulation.dense

import io.circe.{Decoder, Encoder}

final case class DenseEdge(
    id: String,
    sourceNode: Int,
    targetNode: Int,
    physical: Int,
    sourceGroup: Int,
    sourcePort: Int,
    targetGroup: Int,
    targetPort: Int,
    priority: Int,
    higherPhysical: Vector[Int],
    period: Int,
    acceptKind: Int,
    acceptValue: Int,
    excluded: Vector[Int],
    inputCompetitors: Option[Vector[Int]] = None
)

object DenseEdge:
  given Decoder[DenseEdge] =
    Decoder.forProduct15(
      "id",
      "sourceNode",
      "targetNode",
      "physical",
      "sourceGroup",
      "sourcePort",
      "targetGroup",
      "targetPort",
      "priority",
      "higherPhysical",
      "period",
      "acceptKind",
      "acceptValue",
      "excluded",
      "inputCompetitors"
    )(DenseEdge.apply)

  given Encoder.AsObject[DenseEdge] =
    Encoder.forProduct15(
      "id",
      "sourceNode",
      "targetNode",
      "physical",
      "sourceGroup",
      "sourcePort",
      "targetGroup",
      "targetPort",
      "priority",
      "higherPhysical",
      "period",
      "acceptKind",
      "acceptValue",
      "excluded",
      "inputCompetitors"
    )((e: DenseEdge) =>
      (
        e.id,
        e.sourceNode,
        e.targetNode,
        e.physical,
        e.sourceGroup,
        e.sourcePort,
        e.targetGroup,
        e.targetPort,
        e.priority,
        e.higherPhysical,
        e.period,
        e.acceptKind,
        e.acceptValue,
        e.excluded,
        e.inputCompetitors
      )
    )
