package services.simulation.dense

import cats.Eval
import cats.syntax.all.*
import io.circe.{Json, JsonObject}
import scala.annotation.tailrec
import scala.collection.immutable.VectorMap

/**
 * 基于上游 MIT 提交 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 编译顺序为配置路径展开、定义深度合并、端口优先级归一化。
 * Circe Json 本身不可变，因此无需复制输入定义。
 *
 * 此阶段不读取或计算配置 hash，也不依据 hash 跳过配置。
 * 缺少 hash 时仍执行完整编译。名为 hash 的普通配置字段遵循
 * 与其他字段相同的合并规则，# 不作为路径或优先级键分隔符。
 */
object DenseDefinitionConfig:

  val PortPriorityGroupMin: Int = 1
  val PortPriorityGroupMax: Int = 9
  val DefaultPortPriorityGroup: Int = 5

  val CustomPortPriorityGroupsConfigKey: String =
    "customPortPriorityGroups"

  val PortPriorityGroupOverridesConfigKey: String =
    "portPriorityGroups"

  /**
   * 稀疏数组必须保留未赋值位置与显式 JSON null 的区别。
   *
   * 例如 portGroups[2].ports[0] 只修改第三个端口组，
   * 不会把前两个端口组覆盖为 null。
   */
  private type Patch = Json | Fields | Slots

  private final case class Fields(
      values: VectorMap[String, Patch]
  )

  private final case class Slots(
      values: Map[Int, Patch],
      length: Int
  )

  private final case class PathToken(
      key: String,
      indexed: Boolean
  )

  private val PathMatcher =
    """[^\[.\]]+|\[[0-9]+\]""".r

  private val EmptyFields =
    Fields(VectorMap.empty[String, Patch])

  private val EmptySlots =
    Slots(Map.empty[Int, Patch], 0)

  /**
   * 完整解析入口。
   *
   * 自定义优先级开关和覆盖表始终从原始 config 读取。
   * 普通端口优先级则从深度合并后的定义读取。
   */
  def resolve(
      definition: Json,
      config: Json
  ): Either[String, Json] =
    for
      merged <- mergeEntityDefinitionConfig(definition, config)
      resolved <- applyPortPriorityGroupConfig(merged, config)
    yield resolved

  /**
   * 展开点路径和数组下标路径，生成可交换的 JSON 对象。
   *
   * JSON 无法表示稀疏数组空位，因此输出时将空位显示为 null。
   * 需要保留原定义对应位置时应调用 mergeEntityDefinitionConfig，
   * 该方法直接使用内部稀疏结构进行合并。
   */
  def materialize(config: Json): Either[String, Json] =
    compileOverrides(config).map { patch =>
      mergePatch(Json.Null, patch).value
    }

  /**
   * 仅执行配置路径展开和深度合并，不调整端口优先级。
   */
  def mergeEntityDefinitionConfig(
      definition: Json,
      config: Json
  ): Either[String, Json] =
    for
      _ <- requireObject(definition, "definition")
      patch <- compileOverrides(config)
    yield mergePatch(definition, patch).value

  /**
   * 对两个普通 JSON 值执行上游 deepMergeJson 语义。
   *
   * 对象递归合并，数组按下标递归合并并保留左侧尾部。
   * 类型不同或者右侧为标量时使用右侧值。
   * 显式 null 具有覆盖作用。
   */
  def deepMerge(left: Json, right: Json): Json =
    mergePatch(left, right).value

  /**
   * 收集原始自定义端口优先级覆盖表。
   *
   * 仅接受 config.portPriorityGroups 对象。
   * 保留尚未归一化的值以及未匹配当前定义端口的键。
   * 缺失、null、数组和标量均视为空覆盖表。
   */
  def collectOverrides(config: Json): Map[String, Json] =
    config.asObject
      .flatMap(_(PortPriorityGroupOverridesConfigKey))
      .flatMap(_.asObject)
      .map(_.toMap)
      .getOrElse(Map.empty[String, Json])

  /**
   * 收集已归一化的覆盖值，不依赖自定义开关状态。
   */
  def collectPortPriorityGroupOverrides(
      config: Json
  ): Map[String, Int] =
    collectOverrides(config).iterator.map { case (key, value) =>
      key -> normalizePortPriorityGroup(value)
    }.toMap

  def resolvePortPriorityGroupOverrideKey(
      portGroupId: String,
      portId: String
  ): String =
    s"$portGroupId:$portId"

  def isCustomPortPriorityGroupsEnabled(config: Json): Boolean =
    config.asObject
      .flatMap(_(CustomPortPriorityGroupsConfigKey))
      .flatMap(_.asBoolean)
      .contains(true)

  /**
   * 只接受 1 至 9 的整数。
   * 字符串、布尔值、小数、越界值和 null 均归一化为 5。
   */
  def normalizePortPriorityGroup(value: Json): Int =
    value.asNumber
      .flatMap(_.toInt)
      .filter { priority =>
        priority >= PortPriorityGroupMin &&
        priority <= PortPriorityGroupMax
      }
      .getOrElse(DefaultPortPriorityGroup)

  /**
   * 输入 definition 应为已完成配置合并的定义。
   *
   * 自定义关闭时保留并归一化端口自身的 priorityGroup，
   * 包括通过 portGroups[i].ports[j].priorityGroup 写入的值。
   *
   * 自定义开启时只使用 groupId:portId 对应的覆盖值。
   * 未命中或覆盖值非法时使用 5，不回退到端口自身的值。
   */
  def applyPortPriorityGroupConfig(
      definition: Json,
      config: Json
  ): Either[String, Json] =
    for
      root <- requireObject(definition, "definition")
      _ <- requireObject(config, "config")
      customEnabled = isCustomPortPriorityGroupsEnabled(config)
      overrides = collectOverrides(config)
      groups <- readObjectArray(
        root("portGroups").getOrElse(Json.Null),
        "portGroups"
      )
      updatedGroups <- groups.zipWithIndex.traverse {
        case (group, groupIndex) =>
          val groupPath = s"portGroups[$groupIndex]"
          val groupId = group("id").flatMap(_.asString)

          readObjectArray(
            group("ports").getOrElse(Json.Null),
            s"$groupPath.ports"
          ).map { ports =>
            val updatedPorts = ports.map { port =>
              val rawPriority =
                if customEnabled then
                  val matched = for
                    currentGroupId <- groupId
                    portId <- port("id").flatMap(_.asString)
                    key = resolvePortPriorityGroupOverrideKey(
                      currentGroupId,
                      portId
                    )
                    priority <- overrides.get(key)
                  yield priority

                  matched.getOrElse(Json.Null)
                else
                  port("priorityGroup").getOrElse(Json.Null)

              val priority = normalizePortPriorityGroup(rawPriority)

              Json.fromJsonObject(
                port.add("priorityGroup", Json.fromInt(priority))
              )
            }

            Json.fromJsonObject(
              group.add("ports", Json.fromValues(updatedPorts))
            )
          }
      }
    yield Json.fromJsonObject(
      root.add("portGroups", Json.fromValues(updatedGroups))
    )

  /**
   * 按上游 collectDefaultPortPriorityGroups 组装查询上下文。
   *
   * resolveDefaults 由调用方提供，输入包含 definitionId 和
   * connections，返回 None 或 Json.Null 表示没有默认规则。
   *
   * 每条直接连接按两个方向收集，保留输入连接顺序。
   * 未找到邻居设备时忽略对应方向。
   * 此方法不内置设备 ID、注册表或具体游戏规则。
   */
  def collectDefaultPortPriorityGroups(
      devices: Json,
      connections: Json
  )(
      resolveDefaults: Json => Option[Json]
  ): Either[String, Json] =
    for
      deviceObjects <- readObjectArray(devices, "devices")
      connectionObjects <- readObjectArray(connections, "connections")

      deviceEntries <- deviceObjects.zipWithIndex.traverse {
        case (device, index) =>
          val path = s"devices[$index]"

          for
            id <- requireString(device, "id", path)
            definitionId <- requireString(device, "definitionId", path)
            placementOrder <- device("placementOrder")
              .filter(_.isNumber)
              .toRight(s"$path.placementOrder 必须是数字")
          yield (id, definitionId, placementOrder)
      }

      deviceById = deviceEntries.iterator.map {
        case (id, definitionId, placementOrder) =>
          id -> (definitionId, placementOrder)
      }.toMap

      directedConnections <- connectionObjects.zipWithIndex.traverse {
        case (connection, index) =>
          val path = s"connections[$index]"

          for
            source <- readEndpoint(connection, "sourcePort", path)
            target <- readEndpoint(connection, "targetPort", path)
          yield Vector((source, target), (target, source))
      }

      neighbors = directedConnections.flatten.foldLeft(
        Map.empty[String, Vector[Json]]
      ) { case (acc, (port, neighborPort)) =>
        val (deviceId, portGroupId, portId) = port
        val (neighborId, _, _) = neighborPort

        deviceById.get(neighborId) match
          case None =>
            acc

          case Some((neighborDefinitionId, neighborPlacementOrder)) =>
            val entry = Json.obj(
              "portGroupId" -> Json.fromString(portGroupId),
              "portId" -> Json.fromString(portId),
              "neighborDefinitionId" ->
                Json.fromString(neighborDefinitionId),
              "neighborPlacementOrder" -> neighborPlacementOrder
            )

            acc.updated(
              deviceId,
              acc.getOrElse(deviceId, Vector.empty[Json]) :+ entry
            )
      }

      defaults = deviceEntries.foldLeft(JsonObject.empty) {
        case (acc, (id, definitionId, _)) =>
          val context = Json.obj(
            "definitionId" -> Json.fromString(definitionId),
            "connections" -> Json.fromValues(
              neighbors.getOrElse(id, Vector.empty[Json])
            )
          )

          resolveDefaults(context).filterNot(_.isNull) match
            case Some(value) => acc.add(id, value)
            case None        => acc
      }
    yield Json.fromJsonObject(defaults)

  private def readEndpoint(
      connection: JsonObject,
      field: String,
      path: String
  ): Either[String, (String, String, String)] =
    val endpointPath = s"$path.$field"

    for
      endpoint <- requireObject(
        connection(field).getOrElse(Json.Null),
        endpointPath
      )
      deviceId <- requireString(endpoint, "deviceId", endpointPath)
      portGroupId <- requireString(endpoint, "portGroupId", endpointPath)
      portId <- requireString(endpoint, "portDefinitionId", endpointPath)
    yield (deviceId, portGroupId, portId)

  private def requireObject(
      value: Json,
      path: String
  ): Either[String, JsonObject] =
    value.asObject.toRight(s"$path 必须是 JSON 对象")

  private def requireString(
      obj: JsonObject,
      field: String,
      path: String
  ): Either[String, String] =
    obj(field)
      .flatMap(_.asString)
      .toRight(s"$path.$field 必须是字符串")

  private def readObjectArray(
      value: Json,
      path: String
  ): Either[String, Vector[JsonObject]] =
    value.asArray
      .toRight(s"$path 必须是 JSON 数组")
      .flatMap { entries =>
        entries.zipWithIndex.traverse { case (entry, index) =>
          requireObject(entry, s"$path[$index]")
        }
      }

  /**
   * 保持 Object.entries 的属性遍历规则。
   * 合法数组索引形式的属性名先按数值升序排列，
   * 其他属性保持原始 JSON 对象的插入顺序。
   */
  private def orderedEntries(
      obj: JsonObject
  ): Vector[(String, Json)] =
    val entries = obj.toVector

    val (numeric, ordinary) = entries.partition { case (key, _) =>
      javascriptArrayIndex(key).isDefined
    }

    numeric.sortBy { case (key, _) =>
      javascriptArrayIndex(key).getOrElse(Long.MaxValue)
    } ++ ordinary

  private def javascriptArrayIndex(key: String): Option[Long] =
    key.toLongOption.filter { index =>
      index >= 0L &&
      index < 4294967295L &&
      index.toString == key
    }

  /**
   * 与上游路径匹配表达式一致。
   * 点分隔的数字仍为属性名，方括号数字才决定新建数组。
   * 没有点和左方括号的键整体保留。
   */
  private def parseConfigPath(path: String): Vector[PathToken] =
    if !path.contains(".") && !path.contains("[") then
      Vector(PathToken(path, indexed = false))
    else
      PathMatcher.findAllMatchIn(path).map { matched =>
        val token = matched.matched

        if token.startsWith("[") then
          val digits = token.substring(1, token.length - 1)
          val significant = digits.dropWhile(_ == '0')
          val key = if significant.isEmpty then "0" else significant

          PathToken(key, indexed = true)
        else
          PathToken(token, indexed = false)
      }.toVector

  private def compileOverrides(
      config: Json
  ): Either[String, Patch] =
    requireObject(config, "config").flatMap { obj =>
      orderedEntries(obj).foldLeft[Either[String, Patch]](
        Right(EmptyFields)
      ) { case (result, (key, value)) =>
        result.flatMap { root =>
          assignPathValue(
            root,
            parseConfigPath(key),
            value,
            key
          )
        }
      }
    }

  /**
   * 展开已有 JSON 容器时只展开当前层。
   * 已存在的对象或数组沿用原结构。
   * 缺失、null 或标量按照当前路径令牌创建新容器。
   */
  private def containerFor(
      patch: Patch,
      indexed: Boolean
  ): Fields | Slots =
    patch match
      case fields: Fields =>
        fields

      case slots: Slots =>
        slots

      case json: Json =>
        json.asObject match
          case Some(obj) =>
            fieldsFromObject(obj)

          case None =>
            json.asArray match
              case Some(values) =>
                slotsFromArray(values)

              case None =>
                if indexed then EmptySlots else EmptyFields

  private def fieldsFromObject(obj: JsonObject): Fields =
    Fields(
      VectorMap.from(
        obj.toVector.map { case (key, value) =>
          key -> (value: Patch)
        }
      )
    )

  private def slotsFromArray(values: Vector[Json]): Slots =
    Slots(
      values.iterator.zipWithIndex.map { case (value, index) =>
        index -> (value: Patch)
      }.toMap,
      values.length
    )

  /**
   * 使用不可变父节点更新函数保存路径，在叶节点完成后反向重建。
   * 后出现的直接赋值可以替换此前展开的整个子树。
   */
  private def assignPathValue(
      root: Patch,
      path: Vector[PathToken],
      value: Json,
      originalKey: String
  ): Either[String, Patch] =

    type Rebuild = Patch => Patch

    def rebuild(
        leaf: Patch,
        parents: List[Rebuild]
    ): Patch =
      parents.foldLeft(leaf) { (child, parent) =>
        parent(child)
      }

    @tailrec
    def descend(
        current: Patch,
        position: Int,
        parents: List[Rebuild]
    ): Either[String, Patch] =
      if position >= path.length then
        Right(rebuild(value, parents))
      else
        val token = path(position)

        containerFor(current, token.indexed) match
          case Fields(fields) =>
            val child = fields.getOrElse(token.key, Json.Null)

            val update: Rebuild = replacement =>
              Fields(fields.updated(token.key, replacement))

            descend(child, position + 1, update :: parents)

          case Slots(slots, length) =>
            javascriptArrayIndex(token.key) match
              case Some(index) if index >= Int.MaxValue.toLong =>
                Left(
                  s"配置路径 $originalKey 的数组下标超出 Scala Vector 可表示范围"
                )

              case Some(index) =>
                val offset = index.toInt
                val child = slots.getOrElse(offset, Json.Null)

                val update: Rebuild = replacement =>
                  Slots(
                    slots.updated(offset, replacement),
                    math.max(length, offset + 1)
                  )

                descend(child, position + 1, update :: parents)

              case None if token.key == "length" =>
                if position + 1 != path.length then
                  Left(s"配置路径 $originalKey 不能继续展开数组 length")
                else
                  value.asNumber.flatMap(_.toInt).filter(_ >= 0) match
                    case Some(newLength) =>
                      val retained = slots.filter { case (index, _) =>
                        index < newLength
                      }

                      Right(
                        rebuild(Slots(retained, newLength), parents)
                      )

                    case None =>
                      Left(s"配置路径 $originalKey 的数组长度必须是非负整数")

              case None =>
                // JavaScript 数组的非索引属性不参与 JSON 序列化或 forEach。
                Right(rebuild(Slots(slots, length), parents))

    if path.isEmpty then Right(root)
    else descend(root, 0, Nil)

  /**
   * Eval.defer 将深层 JSON 合并转为栈安全的计算。
   * 未被覆盖的 JSON 子树直接共享。
   */
  private def mergePatch(
      left: Json,
      right: Patch
  ): Eval[Json] =
    Eval.defer {
      right match
        case json: Json =>
          json.asObject match
            case Some(obj) if left.isObject =>
              mergeFields(left, fieldsFromObject(obj))

            case _ =>
              json.asArray match
                case Some(values) if left.isArray =>
                  mergeSlots(left, slotsFromArray(values))

                case _ =>
                  Eval.now(json)

        case fields: Fields =>
          mergeFields(left, fields)

        case slots: Slots =>
          mergeSlots(left, slots)
    }

  private def mergeFields(
      left: Json,
      right: Fields
  ): Eval[Json] =
    val initial = left.asObject.getOrElse(JsonObject.empty)

    right.values.foldLeft[Eval[JsonObject]](
      Eval.now(initial)
    ) { case (result, (key, patch)) =>
      result.flatMap { fields =>
        val previous = fields(key).getOrElse(Json.Null)

        mergePatch(previous, patch).map { merged =>
          fields.add(key, merged)
        }
      }
    }.map(fields => Json.fromJsonObject(fields))

  private def mergeSlots(
      left: Json,
      right: Slots
  ): Eval[Json] =
    val existing = left.asArray
    val initial = existing.getOrElse(Vector.empty[Json])

    // 两侧都是数组时，上游只遍历右侧实际存在的元素。
    // 右侧数组的尾部空位不会截断或延长已有的左侧数组。
    val requiredLength = existing match
      case Some(_) =>
        val assignedLength =
          right.values.keysIterator.maxOption.fold(0)(_ + 1)

        math.max(initial.length, assignedLength)

      case None =>
        right.length

    val padded = initial.padTo(requiredLength, Json.Null)

    right.values.toVector.sortBy(_._1).foldLeft[Eval[Vector[Json]]](
      Eval.now(padded)
    ) { case (result, (index, patch)) =>
      result.flatMap { values =>
        mergePatch(values(index), patch).map { merged =>
          values.updated(index, merged)
        }
      }
    }.map(values => Json.fromValues(values))
