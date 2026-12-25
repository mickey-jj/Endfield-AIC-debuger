package services.simulation.dense

import io.circe.Json

/**
 * 固定版上游 acceptRule 的静态求交。
 *
 * itemDomains 的键为物品 ID，值为 ItemDomainFlag 位掩码。
 * activeItemIds 控制当前编译允许参与候选求解的物品。
 *
 * intersectAcceptRules 保留所附上游函数的规则求交语义。
 * intersectForTransfer 在此基础上验证静态目录中存在可行候选，
 * 避免生成位掩码有交集但所有实际候选均被排除的传输边。
 */
object DenseAcceptRules:

  private[dense] enum Base:
    case Domain(flags: Int)
    case Item(itemId: String)
    case NoneAccepted

  private[dense] final case class Rule(
      base: Base,
      exclude: Vector[String]
  ):

    def toJson: Json =
      val baseJson = base match
        case Base.Domain(flags) =>
          Json.obj(
            "kind" -> Json.fromString("domain"),
            "flags" -> Json.fromInt(flags)
          )

        case Base.Item(itemId) =>
          Json.obj(
            "kind" -> Json.fromString("item"),
            "itemId" -> Json.fromString(itemId)
          )

        case Base.NoneAccepted =>
          Json.obj(
            "kind" -> Json.fromString("none")
          )

      Json.obj(
        "base" -> baseJson,
        "exclude" -> Json.fromValues(exclude.map(Json.fromString))
      )

  private final case class Candidates(
      flags: Int,
      itemId: Option[String]
  )

  /**
   * 不认识的规则形状不会降级成允许所有物品。
   */
  private[dense] def decode(json: Json): Either[String, Rule] =
    val cursor = json.hcursor
    val baseCursor = cursor.downField("base")

    for
      kind <- baseCursor.get[String]("kind").left.map(_.message)
      base <- kind match
        case "domain" =>
          baseCursor
            .get[Int]("flags")
            .left.map(_.message)
            .map(Base.Domain.apply)

        case "item" =>
          baseCursor
            .get[String]("itemId")
            .left.map(_.message)
            .map(Base.Item.apply)

        case "none" =>
          Right(Base.NoneAccepted)

        case unknown =>
          Left(s"Unsupported accept rule base kind '$unknown'.")

      exclude <- cursor
        .get[Option[Vector[String]]]("exclude")
        .left.map(_.message)
    yield Rule(
      base = base,
      exclude = exclude.getOrElse(Vector.empty).distinct.sorted
    )

  /**
   * 预先索引活跃物品域。
   * 相同位掩码的物品放在同一集合中，供多个物理连接复用。
   */
  final class Catalog private[DenseAcceptRules] (
      val itemDomains: Map[String, Int],
      val activeItemIds: Set[String]
  ):

    private val activeItemsByDomain: Map[Int, Set[String]] =
      itemDomains.iterator
        .filter { case (itemId, flags) =>
          flags != 0 && activeItemIds.contains(itemId)
        }
        .toVector
        .groupMap(_._2)(_._1)
        .iterator
        .map { case (flags, itemIds) =>
          flags -> itemIds.toSet
        }
        .toMap

    private def resolveAcceptRuleCandidateDomains(
        rule: Rule
    ): Candidates =
      rule.base match
        case Base.Domain(flags) =>
          Candidates(flags, None)

        case Base.Item(itemId) =>
          val flags =
            if activeItemIds.contains(itemId) then
              itemDomains.getOrElse(itemId, 0)
            else 0

          Candidates(flags, Some(itemId))

        case Base.NoneAccepted =>
          Candidates(0, None)

    private[dense] def intersect(
        left: Rule,
        right: Rule
    ): Option[Rule] =
      val leftCandidates = resolveAcceptRuleCandidateDomains(left)
      val rightCandidates = resolveAcceptRuleCandidateDomains(right)
      val sharedFlags = leftCandidates.flags & rightCandidates.flags
      val exclude = (left.exclude ++ right.exclude).distinct.sorted

      (leftCandidates.itemId, rightCandidates.itemId) match
        case (Some(leftItemId), Some(rightItemId)) =>
          Option.when(
            leftItemId == rightItemId &&
              !exclude.contains(leftItemId) &&
              activeItemIds.contains(leftItemId)
          )(
            Rule(Base.Item(leftItemId), exclude)
          )

        case (Some(itemId), None) =>
          intersectItemAndDomain(itemId, sharedFlags, exclude)

        case (None, Some(itemId)) =>
          intersectItemAndDomain(itemId, sharedFlags, exclude)

        case (None, None) =>
          Option.when(sharedFlags != 0)(
            Rule(Base.Domain(sharedFlags), exclude)
          )

    private def intersectItemAndDomain(
        itemId: String,
        sharedFlags: Int,
        exclude: Vector[String]
    ): Option[Rule] =
      itemDomains.get(itemId).flatMap { domain =>
        Option.when(
          activeItemIds.contains(itemId) &&
            (sharedFlags & domain) != 0 &&
            !exclude.contains(itemId)
        )(
          Rule(Base.Item(itemId), exclude)
        )
      }

    private[dense] def hasCandidate(rule: Rule): Boolean =
      rule.base match
        case Base.NoneAccepted =>
          false

        case Base.Item(itemId) =>
          activeItemIds.contains(itemId) &&
            itemDomains.get(itemId).exists(_ != 0) &&
            !rule.exclude.contains(itemId)

        case Base.Domain(flags) =>
          val excluded = rule.exclude.toSet

          flags != 0 &&
            activeItemsByDomain.exists { case (domain, itemIds) =>
              (flags & domain) != 0 &&
                itemIds.exists(itemId => !excluded.contains(itemId))
            }

    private[dense] def intersectForTransfer(
        left: Rule,
        right: Rule
    ): Option[Rule] =
      intersect(left, right).filter(hasCandidate)

    def intersectAcceptRules(
        left: Json,
        right: Json
    ): Option[Json] =
      for
        leftRule <- decode(left).toOption
        rightRule <- decode(right).toOption
        result <- intersect(leftRule, rightRule)
      yield result.toJson

    def intersectForTransfer(
        left: Json,
        right: Json
    ): Option[Json] =
      for
        leftRule <- decode(left).toOption
        rightRule <- decode(right).toOption
        result <- intersectForTransfer(leftRule, rightRule)
      yield result.toJson

  def catalog(itemDomains: Map[String, Int]): Catalog =
    new Catalog(itemDomains, itemDomains.keySet)

  def catalog(
      itemDomains: Map[String, Int],
      activeItemIds: Set[String]
  ): Catalog =
    new Catalog(itemDomains, activeItemIds)

  def intersectAcceptRules(
      left: Json,
      right: Json,
      itemDomains: Map[String, Int],
      activeItemIds: Set[String]
  ): Option[Json] =
    catalog(itemDomains, activeItemIds)
      .intersectAcceptRules(left, right)

  def intersectForTransfer(
      left: Json,
      right: Json,
      itemDomains: Map[String, Int],
      activeItemIds: Set[String]
  ): Option[Json] =
    catalog(itemDomains, activeItemIds)
      .intersectForTransfer(left, right)
