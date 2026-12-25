package services.simulation.dense

import cats.syntax.all.*
import scala.annotation.tailrec

/**
 * 初始声明按槽位视图保存。
 *
 * definition 是蓝图配置合并后的原始槽位定义，可供静态供料读取。
 * initialItem 和 initialCount 是该视图在 share-all 转移之前的初始值。
 * lockItem、capacity 和 ignoreStock 保持各视图独立的声明。
 *
 * domainOverride 是运行拓扑明确给出的域。
 * 普通槽位的 itemFilterType 原样保存在 definition 中。
 * 显式过滤域优先于存储组的默认域。
 */
final case class DenseNativeSlotConfig(
    id: String,
    nodeId: String,
    compiledSlotId: Option[String],
    canonicalSlotId: Option[String],
    initialStateFromSlotId: Option[String],
    definition: Option[StorageSlotDefinition],
    capacity: Long,
    domainOverride: Option[Int],
    lockItem: Int,
    initialItem: Int,
    initialCount: Int,
    ignoreStock: Boolean,
    synthetic: Boolean
):
  def declaredItemFilterType: Option[Int] =
    definition.flatMap(_.itemFilterType)

  def declaredInitialItemType: Option[String] =
    definition.flatMap(_.initialItemType)

  def declaredInitialCount: Option[Long] =
    definition.map(_.initialCount)

  def declaredLock: Option[String] =
    definition.flatMap(_.lock)

  def startsEmpty: Boolean =
    initialStateFromSlotId.isEmpty

/**
 * storage 保留与槽位视图相同的索引空间。
 * slotStorage(i) 为实际储藏的根槽位索引，不进行二次压缩编号。
 *
 * slotCanonicalIndexes 保存紧邻的有向 share-all 目标。
 * capacityGroupStorage 的成员是去重并升序排列后的根索引。
 */
final case class DenseNativeStorageLayout(
    configs: Vector[DenseNativeSlotConfig],
    slotCanonicalIndexes: Vector[Int],
    slotStorage: Vector[Int],
    storageSlotViews: Vector[Vector[Int]],
    storage: Vector[DenseStorage],
    slotCapacityGroups: Vector[Int],
    capacityGroupIds: Vector[String],
    capacityGroupStorage: Vector[Vector[Int]],
    capacityGroupLimits: Vector[Int],
    documentLinkedStorageGroups: Set[(String, String)]
):
  val slotLocks: Vector[Int] =
    configs.map(_.lockItem)

  val slotCapacities: Vector[Long] =
    configs.map(_.capacity)

  val slotIgnoreStock: Vector[Boolean] =
    configs.map(_.ignoreStock)

  val slotInitialItemIndexes: Vector[Int] =
    storage.map(_.item)

  val slotInitialCounts: Vector[Int] =
    storage.map(_.count)

  val storageSlotViewOffsets: Vector[Int] =
    DenseNativeChecks.offsets(storageSlotViews)

  val storageSlotViewIndexes: Vector[Int] =
    storageSlotViews.flatten

  val capacityGroupSlotOffsets: Vector[Int] =
    DenseNativeChecks.offsets(capacityGroupStorage)

  val capacityGroupSlotIndexes: Vector[Int] =
    capacityGroupStorage.flatten

  def isStorageRoot(index: Int): Boolean =
    slotStorage.lift(index).contains(index)

  def rootConfig(viewIndex: Int): Option[DenseNativeSlotConfig] =
    slotStorage.lift(viewIndex).flatMap(configs.lift)

private[dense] object DenseNativeStorageCompiler:

  private val NoItem = DenseNativeTransportLayout.IndexNone

  private final case class Link(
      id: String,
      linkType: String,
      sources: Vector[Int],
      targets: Vector[Int],
      pairs: Vector[(Int, Int)],
      documentLink: Boolean
  ):
    def members: Vector[Int] =
      sources ++ targets

  private final case class Aliases(
      direct: Vector[Int],
      initial: Vector[DenseStorage]
  )

  private final case class Capacities(
      indexes: Vector[Int],
      ids: Vector[String],
      members: Vector[Vector[Int]],
      limits: Vector[Int]
  )

  def compile(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      slotIndex: Map[String, Int],
      itemIndex: Map[String, Int]
  ): Either[String, DenseNativeStorageLayout] =
    val views = runtime.slotOrder.map(runtime.slots.apply)
    val viewsByCompiled = views
      .flatMap(view => view.compiledSlotId.map(_ -> view.id))
      .groupMap(_._1)(_._2)

    for
      configs <- views.traverse { view =>
        compileConfig(topology, runtime, view, itemIndex)
      }
      _ <- validateViewBindings(
        topology,
        runtime,
        viewsByCompiled
      )
      splitLinks <- runtime.splitLinks.traverse { link =>
        normalizeLink(
          link.id,
          link.linkType,
          link.sourceSlotIds,
          link.targetSlotIds,
          link.targetSlotIdBySourceSlotId,
          false,
          id => DenseNativeChecks.resolve(slotIndex, id, "split slot")
        )
      }
      splitAliasPairs = splitLinks
        .filter(_.linkType == "share-all")
        .flatMap(_.pairs)
        .toSet
      documentLinks <- topology.slotLinks.zipWithIndex.traverse {
        case (link, index) =>
          readDocumentLink(
            link,
            index,
            topology,
            viewsByCompiled,
            slotIndex,
            splitAliasPairs
          )
      }
      links = documentLinks ++ splitLinks
      _ <- DenseNativeChecks.index(links.map(_.id), "slot link")
      aliases <- compileAliases(configs, links)
      roots <- flattenAliases(aliases.direct, runtime.slotOrder)
      _ <- validatePhysicalRoots(topology, views, roots)
      groups <- compileCapacityGroups(configs, roots, links)
      linkedGroups = documentLinks
        .filter(_.documentLink)
        .flatMap(_.members)
        .map(i => runtime.nodes(views(i).nodeId))
        .map(node => node.deviceId -> node.sourceStorageSlotGroupId)
        .toSet
    yield DenseNativeStorageLayout(
      configs = configs,
      slotCanonicalIndexes = aliases.direct,
      slotStorage = roots,
      storageSlotViews = DenseNativeChecks.reverse(roots, views.size),
      storage = aliases.initial,
      slotCapacityGroups = groups.indexes,
      capacityGroupIds = groups.ids,
      capacityGroupStorage = groups.members,
      capacityGroupLimits = groups.limits,
      documentLinkedStorageGroups = linkedGroups
    )

  private def compileConfig(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      view: DenseCompiledSlotView,
      itemIndex: Map[String, Int]
  ): Either[String, DenseNativeSlotConfig] =
    def physical(
        id: String,
        role: String
    ): Either[String, CompiledStorageSlot] =
      topology.slots.get(id).toRight(
        s"""Slot view "${view.id}" references missing $role "$id"."""
      )

    def item(
        id: Option[String],
        role: String
    ): Either[String, Int] =
      id match
        case None => Right(NoItem)
        case Some(value) =>
          DenseNativeChecks.resolve(
            itemIndex,
            value,
            s"""$role of slot "${view.id}""""
          )

    for
      source <- view.compiledSlotId.traverse(id => physical(id, "source slot"))
      canonical <- view.canonicalSlotId.traverse(id =>
        physical(id, "canonical slot")
      )
      initial <- view.initialStateFromSlotId.traverse(id =>
        physical(id, "initial state slot")
      )
      _ <- DenseNativeChecks.ensure(
        view.synthetic || source.nonEmpty,
        s"""Ordinary slot view "${view.id}" has no compiledSlotId."""
      )
      _ <- source.traverse_ { slot =>
        for
          _ <- DenseNativeChecks.ensure(
            slot.deviceId == runtime.nodes(view.nodeId).deviceId,
            s"""Slot view "${view.id}" references a slot owned by another device."""
          )
          _ <- DenseNativeChecks.ensure(
            slot.storageSlotGroupId == view.storageSlotGroupId,
            s"""Slot view "${view.id}" references a different storage group."""
          )
          _ <- DenseNativeChecks.ensure(
            canonical.forall(_.id == slot.canonicalSlotId),
            s"""Slot view "${view.id}" has inconsistent canonicalSlotId."""
          )
        yield ()
      }
      _ <- DenseNativeChecks.ensure(
        view.synthetic ||
          (view.capacityOverride.isEmpty && view.domainOverride.isEmpty),
        s"""Ordinary slot view "${view.id}" contains a synthetic override."""
      )
      capacity <- view.capacityOverride.map(_.toLong)
        .orElse(source.map(_.definition.capacity))
        .toRight(s"""Slot view "${view.id}" has no declared capacity.""")
      _ <- DenseNativeChecks.ensure(
        capacity >= 0L,
        s"""Slot view "${view.id}" has negative capacity $capacity."""
      )
      definition = source.map(_.definition)
      initialDefinition = initial.map(_.definition)
      lock <- item(definition.flatMap(_.lock), "lock item")
      initialItem <- item(
        initialDefinition.flatMap(_.initialItemType)
          .orElse(initialDefinition.flatMap(_.lock)),
        "initial item"
      )
      count <- DenseNativeChecks.nonNegativeInt(
        initialDefinition.fold(0L)(_.initialCount),
        s"""Initial count of slot "${view.id}""""
      )
      _ <- DenseNativeChecks.ensure(
        count == 0 || initialItem != NoItem,
        s"""Slot view "${view.id}" has positive initialCount without an item or lock."""
      )
    yield DenseNativeSlotConfig(
      id = view.id,
      nodeId = view.nodeId,
      compiledSlotId = view.compiledSlotId,
      canonicalSlotId = view.canonicalSlotId,
      initialStateFromSlotId = view.initialStateFromSlotId,
      definition = definition,
      capacity = capacity,
      domainOverride = view.domainOverride.orElse(source.map { slot =>
        slot.definition.itemFilterType.getOrElse(topology.storageSlotGroups(slot.storageSlotGroupId).kind)
      }),
      lockItem = lock,
      initialItem = initialItem,
      initialCount = count,
      ignoreStock = definition.exists(_.ignoreStock),
      synthetic = view.synthetic
    )

  private def validateViewBindings(
      topology: DenseTopology,
      runtime: DenseRuntimeNodeTopology,
      actual: Map[String, Vector[String]]
  ): Either[String, Unit] =
    val declared = runtime.slotViewIdsByCompiledSlotId
    val keys = (actual.keySet ++ declared.keySet).toVector.sorted

    for
      _ <- keys.traverse_ { id =>
        val expected = actual.getOrElse(id, Vector.empty)
        val provided = declared.getOrElse(id, Vector.empty)
        for
          _ <- DenseNativeChecks.ensure(
            topology.slots.contains(id),
            s"""Slot view binding references missing compiled slot "$id"."""
          )
          _ <- DenseNativeChecks.index(provided, s"""view of slot "$id"""")
          _ <- DenseNativeChecks.ensure(
            expected.toSet == provided.toSet,
            s"""Slot view bindings disagree for compiled slot "$id"."""
          )
        yield ()
      }
      _ <- runtime.slotOrder
        .map(runtime.slots.apply)
        .flatMap(_.initialStateFromSlotId)
        .groupMapReduce(identity)(_ => 1)(_ + _)
        .toVector
        .sortBy(_._1)
        .traverse_ { case (id, count) =>
          DenseNativeChecks.ensure(
            count == 1,
            s"""Initial stock of compiled slot "$id" is inherited by $count views."""
          )
        }
    yield ()

  /**
   * 直接消费物理编译阶段的单对单槽位链接。
   *
   * 拆分视图只有在已有明确的 share-all 输入至输出映射时，
   * 才能使用该映射的终点作为物理链接端点。
   * share-cap 拆分视图具有独立库存，不能猜测端点。
   */
  private def readDocumentLink(
      compiled: CompiledSlotLink,
      index: Int,
      topology: DenseTopology,
      viewsByCompiled: Map[String, Vector[String]],
      slotIndex: Map[String, Int],
      splitAliasPairs: Set[(Int, Int)]
  ): Either[String, Link] =
    def resolve(id: String): Either[String, Int] =
      def resolveView(viewId: String): Either[String, Int] =
        DenseNativeChecks.resolve(
          slotIndex,
          viewId,
          s"slotLinks[$index] slot view"
        )

      if !topology.slots.contains(id) then
        Left(
          s"""slotLinks[$index] references missing compiled slot "$id"."""
        )
      else
        viewsByCompiled.getOrElse(id, Vector.empty) match
          case Vector(view) =>
            resolveView(view)

          case Vector(first, second) =>
            for
              a <- resolveView(first)
              b <- resolveView(second)
              target <- (
                splitAliasPairs.contains(a -> b),
                splitAliasPairs.contains(b -> a)
              ) match
                case (true, false) =>
                  Right(b)
                case (false, true) =>
                  Right(a)
                case _ =>
                  Left(
                    s"""slotLinks[$index] cannot uniquely resolve split views "$first" and "$second" of compiled slot "$id"."""
                  )
            yield target

          case Vector() =>
            Left(
              s"""slotLinks[$index] has no layout view for compiled slot "$id"."""
            )

          case multiple =>
            Left(
              s"""slotLinks[$index] has ambiguous views for compiled slot "$id": ${multiple.mkString(", ")}."""
            )

    val definition = compiled.definition
    val sourceId = compiled.sourceSlotId
    val targetId = compiled.targetSlotId

    for
      id <- definition.extra("id")
        .flatMap(_.asString)
        .filterNot(_.isBlank)
        .toRight(
          s"slotLinks[$index].definition.extra.id must be a non-empty string."
        )
      kind <- definition.linkType
        .filterNot(_.isBlank)
        .toRight(
          s"""Slot link "$id" has no declared link type."""
        )
      _ <- DenseNativeChecks.ensure(
        kind == "share-all" || kind == "share-cap",
        s"""Slot link "$id" has unsupported linkType "$kind"."""
      )
      _ <- DenseNativeChecks.ensure(
        compiled.isAlias == (kind == "share-all"),
        s"""Slot link "$id" has inconsistent isAlias and linkType "$kind"."""
      )
      source <- resolve(sourceId)
      target <- resolve(targetId)
      _ <- DenseNativeChecks.ensure(
        !compiled.isAlias || source != target,
        s"""share-all link "$id" contains a self-link at "$sourceId"."""
      )
    yield Link(
      id = id,
      linkType = kind,
      sources = Vector(source),
      targets = Vector(target),
      pairs =
        if compiled.isAlias then Vector(source -> target)
        else Vector.empty,
      documentLink = topology.slots(targetId).deviceId != DenseRebuildingDepot.DeviceId
    )

  private def normalizeLink(
      id: String,
      linkType: String,
      sourceIds: Vector[String],
      targetIds: Vector[String],
      mapping: Map[String, String],
      documentLink: Boolean,
      resolve: String => Either[String, Int]
  ): Either[String, Link] =
    for
      _ <- DenseNativeChecks.ensure(
        linkType == "share-all" || linkType == "share-cap",
        s"""Slot link "$id" has unsupported linkType "$linkType"."""
      )
      _ <- DenseNativeChecks.ensure(
        sourceIds.nonEmpty && targetIds.nonEmpty,
        s"""Slot link "$id" has an empty endpoint set."""
      )
      _ <- DenseNativeChecks.index(sourceIds, s"""source of link "$id"""")
      _ <- DenseNativeChecks.index(targetIds, s"""target of link "$id"""")
      sources <- sourceIds.traverse(resolve)
      targets <- targetIds.traverse(resolve)
      pairs <-
        if linkType == "share-cap" then
          Right(Vector.empty[(Int, Int)])
        else
          for
            _ <- DenseNativeChecks.ensure(
              mapping.keySet == sourceIds.toSet,
              s"""share-all link "$id" does not map exactly its declared sources."""
            )
            resolved <- sourceIds.zip(sources).traverse {
              case (sourceId, source) =>
                val targetId = mapping(sourceId)
                for
                  _ <- DenseNativeChecks.ensure(
                    targetIds.contains(targetId),
                    s"""share-all link "$id" maps "$sourceId" to undeclared target "$targetId"."""
                  )
                  target <- resolve(targetId)
                  _ <- DenseNativeChecks.ensure(
                    source != target,
                    s"""share-all link "$id" contains a self-link at "$sourceId"."""
                  )
                yield source -> target
            }
          yield resolved
    yield Link(
      id = id,
      linkType = linkType,
      sources = sources,
      targets = targets,
      pairs = pairs,
      documentLink = documentLink
    )

  /**
   * 先确定全部有向别名及最终根，再按链接声明顺序归集初始库存。
   * 每个来源只贡献自身初始库存一次，允许多个来源共享同一个根。
   * 保留紧邻目标，避免链式链接顺序导致库存滞留在非根槽位。
   */
  private def compileAliases(
      configs: Vector[DenseNativeSlotConfig],
      links: Vector[Link]
  ): Either[String, Aliases] =
    val pairs = links
      .filter(_.linkType == "share-all")
      .flatMap(_.pairs)

    val initial = configs.map { config =>
      DenseStorage(
        item = config.initialItem,
        count = config.initialCount,
        reserved = 0
      )
    }

    for
      direct <- pairs.foldLeftM(configs.indices.toVector) {
        case (indexes, (source, target)) =>
          DenseNativeChecks.ensure(
            indexes(source) == source,
            s"""Slot "${configs(source).id}" has multiple outgoing share-all links."""
          ).map(_ => indexes.updated(source, target))
      }
      roots <- flattenAliases(direct, configs.map(_.id))
      merged <- pairs.foldLeftM(initial) {
        case (storage, (source, _)) =>
          val root = roots(source)
          val sourceState = initial(source)
          val rootState = storage(root)
          val rootConfig = configs(root)

          val item =
            if rootState.item == NoItem then sourceState.item
            else rootState.item

          for
            _ <- DenseNativeChecks.ensure(
              source != root,
              s"""Slot "${configs(source).id}" resolves to itself through share-all."""
            )
            _ <- DenseNativeChecks.ensure(
              sourceState.count == 0 || sourceState.item == item,
              s"""Initial stock of slot "${configs(source).id}" conflicts with item of shared root "${rootConfig.id}"."""
            )
            _ <- DenseNativeChecks.ensure(
              rootConfig.lockItem == NoItem ||
                item == NoItem ||
                rootConfig.lockItem == item,
              s"""Shared root "${rootConfig.id}" has an incompatible locked item."""
            )
            count <- DenseNativeChecks.nonNegativeInt(
              rootState.count.toLong + sourceState.count.toLong,
              s"""Merged stock of slot "${rootConfig.id}""""
            )
            _ <- DenseNativeChecks.ensure(
              count.toLong <= rootConfig.capacity,
              s"""Merged stock $count exceeds capacity ${rootConfig.capacity} of shared root "${rootConfig.id}"."""
            )
          yield storage
            .updated(root, DenseStorage(item, count, 0))
            .updated(source, DenseStorage(NoItem, 0, 0))
      }
    yield Aliases(
      direct = direct,
      initial = merged
    )

  private def flattenAliases(
      direct: Vector[Int],
      ids: Vector[String]
  ): Either[String, Vector[Int]] =
    @tailrec
    def root(
        start: Int,
        current: Int,
        remaining: Int,
        known: Map[Int, Int],
        path: List[Int]
    ): Either[String, (Int, List[Int])] =
      if current < 0 || current >= direct.size then
        Left(s"""Slot "${ids(start)}" has an invalid alias index $current.""")
      else
        known.get(current) match
          case Some(value) =>
            Right(value -> path)
          case None =>
            val next = direct(current)
            if next == current then
              Right(current -> (current :: path))
            else if remaining == 0 then
              Left(
                s"""Dense topology contains a slot alias cycle at "${ids(start)}"."""
              )
            else
              root(start, next, remaining - 1, known, current :: path)

    direct.indices.foldLeft[Either[String, Map[Int, Int]]](
      Right(Map.empty)
    ) { case (result, i) =>
      result.flatMap { known =>
        root(i, i, direct.size, known, Nil).map { case (target, path) =>
          path.foldLeft(known)((acc, index) => acc.updated(index, target))
        }
      }
    }.map { roots =>
      direct.indices.toVector.map(roots.apply)
    }

  private def validatePhysicalRoots(
      topology: DenseTopology,
      views: Vector[DenseCompiledSlotView],
      roots: Vector[Int]
  ): Either[String, Unit] =
    views.indices.toVector.traverse_ { i =>
      val view = views(i)

      view.compiledSlotId.traverse_ { source =>
        val expected = topology.slots(source).canonicalSlotId
        val actual = views(roots(i)).compiledSlotId

        DenseNativeChecks.ensure(
          actual.contains(expected),
          s"""Slot view "${view.id}" resolves to physical slot ${actual.getOrElse("<synthetic>")}, expected "$expected". The physical and runtime share-all graphs disagree."""
        )
      }
    }

  private def compileCapacityGroups(
      configs: Vector[DenseNativeSlotConfig],
      roots: Vector[Int],
      links: Vector[Link]
  ): Either[String, Capacities] =
    val empty = Capacities(
      indexes = Vector.fill(configs.size)(-1),
      ids = Vector.empty,
      members = Vector.empty,
      limits = Vector.empty
    )

    links.filter(_.linkType == "share-cap")
      .foldLeft[Either[String, Capacities]](Right(empty)) {
        case (result, link) =>
          result.flatMap { state =>
            val members = link.members.map(roots.apply).distinct.sorted
            val limit = link.members.foldLeft(0L) { (maximum, i) =>
              math.max(maximum, configs(i).capacity)
            }
            val group = state.ids.size

            DenseNativeChecks.nonNegativeInt(
              limit,
              s"""Capacity limit of link "${link.id}""""
            ).map { intLimit =>
              Capacities(
                indexes = members.foldLeft(state.indexes) { (indexes, i) =>
                  indexes.updated(i, group)
                },
                ids = state.ids :+ link.id,
                members = state.members :+ members,
                limits = state.limits :+ intLimit
              )
            }
          }
      }

