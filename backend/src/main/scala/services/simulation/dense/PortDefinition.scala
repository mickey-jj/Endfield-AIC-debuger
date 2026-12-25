package services.simulation.dense

import io.circe.{Decoder, Encoder, Json}

/**
 * acceptRule 与 admissionRule 原样保留。
 * 当前阶段仅生成物理边，不对物品执行准入判定。
 */
final case class PortDefinition(
    id: String,
    localCellX: Int,
    localCellY: Int,
    edge: GridEdge,
    acceptRule: Json,
    admissionRule: Option[Json],
    priorityGroup: Int,
    roundRobinSeed: Int
):
  def localCell: GridPoint =
    GridPoint(localCellX, localCellY)

object PortDefinition:
  given Decoder[PortDefinition] = Decoder.instance { cursor =>
    for
      id <- DenseJson.nonEmptyId(cursor, "id")
      x <- cursor.get[Int]("localCellX")
      y <- cursor.get[Int]("localCellY")
      edge <- cursor.get[GridEdge]("edge")
      acceptRule <- DenseJson.fieldOr(cursor, "acceptRule", Json.Null)
      admissionRule <- cursor.get[Option[Json]]("admissionRule")
      priorityGroup <- DenseJson.fieldOr(cursor, "priorityGroup", 0)
      roundRobinSeed <- DenseJson.fieldOr(cursor, "roundRobinSeed", 0)
    yield PortDefinition(
      id,
      x,
      y,
      edge,
      acceptRule,
      admissionRule,
      priorityGroup,
      roundRobinSeed
    )
  }

  given Encoder.AsObject[PortDefinition] =
    Encoder.AsObject.derived[PortDefinition]
