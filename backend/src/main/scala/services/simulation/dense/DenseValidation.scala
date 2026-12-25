package services.simulation.dense

import scala.annotation.tailrec
import scala.collection.immutable.VectorMap

private[dense] object DenseValidation:
  def traverse[A, B](
      values: Vector[A]
  )(
      operation: A => Either[String, B]
  ): Either[String, Vector[B]] =
    @tailrec
    def loop(
        remaining: Vector[A],
        result: Vector[B]
    ): Either[String, Vector[B]] =
      remaining.headOption match
        case None =>
          Right(result)
        case Some(value) =>
          operation(value) match
            case Left(error) =>
              Left(error)
            case Right(compiled) =>
              loop(remaining.drop(1), result :+ compiled)

    loop(values, Vector.empty[B])

  def unique(
      values: Vector[String],
      label: String
  ): Either[String, Unit] =
    @tailrec
    def loop(
        remaining: Vector[String],
        seen: Set[String]
    ): Either[String, Unit] =
      remaining.headOption match
        case None =>
          Right(())
        case Some(id) if id.trim.isEmpty =>
          Left(s"$label 存在空 ID")
        case Some(id) if seen.contains(id) =>
          Left(s"$label 存在重复 ID $id")
        case Some(id) =>
          loop(remaining.drop(1), seen + id)

    loop(values, Set.empty[String])

  def indexById[A](
      values: Vector[A],
      label: String
  )(
      id: A => String
  ): Either[String, Map[String, A]] =
    unique(values.map(id), label).map { _ =>
      VectorMap.from(values.map(value => id(value) -> value))
    }

  def validateDocument(document: BlueprintDocument): Either[String, Unit] =
    val ordered = document.entityOrder.toSet
    val actual = document.entities.keySet
    val missing = (ordered -- actual).toVector.sorted
    val unordered = (actual -- ordered).toVector.sorted

    for
      _ <- Either.cond(document.baseId.trim.nonEmpty, (), "baseId 不能为空")
      _ <- unique(document.entityOrder, "entityOrder")
      _ <- Either.cond(
        missing.isEmpty,
        (),
        s"entityOrder 引用了不存在的实体 ${missing.mkString(", ")}"
      )
      _ <- Either.cond(
        unordered.isEmpty,
        (),
        s"存在未列入 entityOrder 的实体 ${unordered.mkString(", ")}"
      )
      _ <- traverse(document.entityOrder) { id =>
        document.entities.get(id).toRight(s"缺少实体 $id").flatMap { entity =>
          Either.cond(
            entity.id.forall(_ == id),
            (),
            s"实体记录键 $id 与实体自身 ID 不一致"
          )
        }
      }
    yield ()

  def validateDefinition(definition: EntityDefinition): Either[String, Unit] =
    val prefix = s"定义 ${definition.id}"
    val portGroupIds = definition.portGroups.map(_.id).toSet
    val storageGroupIds = definition.storageSlotGroups.map(_.id).toSet

    val routingKeys = definition.portGroups.flatMap { group =>
      group.ports.map(port => DenseIds.routingKey(group.id, port.id))
    }

    for
      _ <- Either.cond(
        definition.footprint.isValid,
        (),
        s"$prefix 的 footprint 非法"
      )
      _ <- unique(definition.portGroups.map(_.id), s"$prefix 的端口组")
      _ <- unique(
        definition.storageSlotGroups.map(_.id),
        s"$prefix 的存储组"
      )
      _ <- unique(
        definition.portStorageBindings.map(_.id),
        s"$prefix 的端口存储绑定"
      )
      _ <- unique(routingKeys, s"$prefix 的 routing 键")
      _ <- traverse(definition.portGroups) { group =>
        for
          _ <- unique(group.ports.map(_.id), s"$prefix 端口组 ${group.id}")
          _ <- traverse(group.ports) { port =>
            Either.cond(
              definition.footprint.contains(port.localCell),
              (),
              s"$prefix 端口 ${group.id}.${port.id} 的局部坐标超出占地"
            )
          }
        yield ()
      }
      _ <- traverse(definition.storageSlotGroups) { group =>
        for
          _ <- unique(group.slots.map(_.id), s"$prefix 存储组 ${group.id}")
          _ <- traverse(group.slots) { slot =>
            Either.cond(
              slot.capacity >= 0L &&
                slot.initialCount >= 0L &&
                slot.initialCount <= slot.capacity,
              (),
              s"$prefix 槽位 ${group.id}.${slot.id} 的容量或初始数量非法"
            )
          }
        yield ()
      }
      _ <- traverse(definition.portStorageBindings) { binding =>
        for
          _ <- Either.cond(
            portGroupIds.contains(binding.portGroupId),
            (),
            s"$prefix 绑定 ${binding.id} 引用了未知端口组 ${binding.portGroupId}"
          )
          _ <- Either.cond(
            storageGroupIds.contains(binding.storageSlotGroupId),
            (),
            s"$prefix 绑定 ${binding.id} 引用了未知存储组 ${binding.storageSlotGroupId}"
          )
        yield ()
      }
    yield ()
