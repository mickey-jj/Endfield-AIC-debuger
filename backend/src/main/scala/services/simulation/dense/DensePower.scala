package services.simulation.dense

import DenseRecipeStatic.LocalRect

/**
 * 上游 collectPoweredEntityIds、resolvePowerStatus 与 computeTotalPowerDemand 的固定规则。
 *
 * 供电覆盖使用实体矩形与供电范围相交的规则；范围几何按设备旋转后平移到世界坐标。
 * 需求为零的设备为 no-power-needed，虚拟设备没有静态定义，同样视为无需供电。
 */
private[dense] object DensePower:

  final case class DevicePower(status: String, demand: Double)

  val NoPowerNeeded: String = "no-power-needed"
  val InPowerRange: String = "in-power-range"
  val OutOfPowerRange: String = "out-of-power-range"

  private def number(fields: io.circe.JsonObject, key: String): Option[Double] =
    fields(key).flatMap(_.asNumber).map(_.toDouble)

  private def demand(definition: EntityDefinition): Double =
    number(definition.extra, "powerDemand")
      .filter(value => !value.isNaN && !value.isInfinite)
      .map(value => math.max(0.0, value))
      .getOrElse(0.0)

  private def powerRange(definition: EntityDefinition): Option[LocalRect] =
    definition.extra("ranges").flatMap(_.asArray).flatMap { ranges =>
      ranges
        .flatMap(_.asObject)
        .find { range =>
          range("interactionKind").flatMap(_.asString).contains("power")
        }
        .flatMap { range =>
          range("localRect").flatMap(_.asObject).flatMap { rect =>
            for
              x <- number(rect, "x").map(_.toInt)
              y <- number(rect, "y").map(_.toInt)
              width <- number(rect, "width").map(_.toInt)
              height <- number(rect, "height").map(_.toInt)
            yield LocalRect(x, y, width, height)
          }
        }
    }

  /** 局部范围相对旋转后的左上角平移，与环境范围使用同一换算。 */
  private def world(
      device: CompiledSimulationDevice,
      rect: LocalRect
  ): LocalRect =
    val width = device.footprint.width
    val height = device.footprint.height

    val rotated = device.rotation match
      case GridRotation.R0 => rect
      case GridRotation.R90 =>
        LocalRect(width - rect.y - rect.height, rect.x, rect.height, rect.width)
      case GridRotation.R180 =>
        LocalRect(
          width - rect.x - rect.width,
          height - rect.y - rect.height,
          rect.width,
          rect.height
        )
      case GridRotation.R270 =>
        LocalRect(rect.y, height - rect.x - rect.width, rect.height, rect.width)

    rotated.copy(
      x = rotated.x + device.position.x,
      y = rotated.y + device.position.y
    )

  private def intersects(left: LocalRect, right: LocalRect): Boolean =
    left.x + left.width > right.x &&
      left.x < right.x + right.width &&
      left.y + left.height > right.y &&
      left.y < right.y + right.height

  def allowDuplicateRecipes(definition: EntityDefinition): Boolean =
    definition
      .extra("recipeChannelBehavior")
      .flatMap(_.asObject)
      .flatMap(_("allowDuplicateRecipesAcrossChannels"))
      .flatMap(_.asBoolean)
      .getOrElse(false)

  def resolve(
      topology: DenseTopology,
      definitions: Map[String, EntityDefinition]
  ): (Map[String, DevicePower], Double) =
    val devices = topology.deviceOrder.flatMap(topology.devices.get)

    val ranges = devices.flatMap { device =>
      definitions
        .get(device.definitionId)
        .flatMap(powerRange)
        .map(rect => world(device, rect))
    }

    val byDevice = devices.map { device =>
      val deviceDemand = definitions
        .get(device.definitionId)
        .map(demand)
        .getOrElse(0.0)

      val rect = LocalRect(
        device.position.x,
        device.position.y,
        device.footprint.width,
        device.footprint.height
      )

      val powered = ranges.exists(range => intersects(rect, range))

      val status =
        if deviceDemand == 0.0 then NoPowerNeeded
        else if powered then InPowerRange
        else OutOfPowerRange

      device.id -> DevicePower(status, deviceDemand)
    }.toMap

    val total = byDevice.values
      .filter(_.status == InPowerRange)
      .map(_.demand)
      .sum

    (byDevice, total)
