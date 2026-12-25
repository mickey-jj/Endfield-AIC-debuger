package services.simulation.dense

import io.circe.JsonObject
import scala.collection.immutable.{Map, Vector}
import services.registry.objects.{FacilityDef, Medium, PortType}

/**
 * schema 1 到 schema 7 的显式映射表。
 *
 * 对照版本为 MIT 上游提交
 * 46b0491749740b232f9bc352a1990c6135a6c1b1。
 *
 * 本文件不内置未经核对的设备、端口、配方或旋转对应关系。
 * 调用方应使用与该提交对应的 registry 和旧定义构造映射表。
 *
 * 映射表中的 Vector 在转换前检查重复键，避免通过直接构建 Map
 * 静默覆盖重复的映射记录。
 */
final case class DenseLegacyAdapterMapping(
    board: DenseLegacyAdapterMapping.Board,
    facilities: Vector[DenseLegacyAdapterMapping.Facility],
    media: Map[Medium, DenseLegacyAdapterMapping.Transport],
    directions: Map[PortType, DenseLegacyAdapterMapping.Flow],
    checkedConfig: Option[DenseLegacyAdapterMapping.CheckedConfig] = None
)

object DenseLegacyAdapterMapping:

  val UpstreamCommit: String =
    "46b0491749740b232f9bc352a1990c6135a6c1b1"

  /**
   * 仅允许经过核对的画布规格。
   *
   * initialGridPoint 是 schema 7 元数据，不参与设备或线路坐标计算。
   * outerRing 必须与旧图一致，不能将它自动转换成坐标偏移。
   */
  final case class Board(
      ruleVersion: String,
      width: Int,
      height: Int,
      outerRing: Int,
      baseId: String,
      initialGridPoint: GridPoint
  )

  /**
   * 由调用方提供蓝图元数据。
   *
   * 不通过系统时间、随机 UUID 或旧设备标识推导这些字段。
   * 蓝图名称直接使用 FactoryLayout.name。
   */
  final case class Metadata(
      blueprintId: String,
      version: String,
      description: String,
      createdAt: String,
      updatedAt: String
  )

  enum Transport:
    case Belt
    case Pipe

    def isPipe: Boolean =
      this == Pipe

  enum Flow:
    case Input
    case Output

  /**
   * 枚举顺序与旧 BoardGeometry.HEADINGS 一致。
   */
  enum Side(val dx: Int, val dy: Int):
    case North extends Side(0, -1)
    case East extends Side(1, 0)
    case South extends Side(0, 1)
    case West extends Side(-1, 0)

    def rotated(quarterTurns: Int): Side =
      Side.fromOrdinal((ordinal + quarterTurns) % 4)

  /**
   * 显式声明设备能否使用已核对的默认运行状态。
   *
   * VerifiedPlain 只适用于已确认默认配置等价的设备。
   * 它不授权丢弃 Device 中实际存在的库存、供电或进料字段。
   *
   * RequiresRecipe 允许使用明确映射且通过 CheckedConfig 验证的配方。
   *
   * RequiresAdditionalState 用于依赖外部供料、电网、初始库存、
   * 激活条件或其他尚未实现的状态的设备。
   *
   * Unverified 始终拒绝转换。
   */
  enum StatePolicy:
    case VerifiedPlain
    case RequiresRecipe
    case RequiresAdditionalState(detail: String)
    case Unverified

  /**
   * legacyDefinition 保存映射核对时使用的旧定义快照。
   *
   * 实际转换仍通过 lookup 取得旧定义，并与快照进行比较。
   * 这样可以检测旧 registry 更新后过期的映射。
   *
   * definitionId 是上游设备定义 ID。
   * 不允许由 legacyDefinition.id 自动回退得到。
   */
  final case class Facility(
      legacyDefinition: FacilityDef,
      definitionId: String,
      rotations: Vector[Rotation],
      statePolicy: StatePolicy,
      recipes: Vector[Recipe] = Vector.empty
  )

  /**
   * 每个已核对的旧旋转值均须单独提供一条记录。
   *
   * size 和 ports 描述上游设备在目标旋转下的实际几何。
   * size 是旋转后的占地尺寸。
   * ports 中的坐标相对于旋转后占地矩形的左上角。
   *
   * 当前边界仅支持旧设备与上游设备占地、端口位置及方向完全一致，
   * 且不需要平移设备锚点的情况。
   */
  final case class Rotation(
      legacyRotation: Int,
      rotation: GridRotation,
      size: GridPoint,
      ports: Vector[Port]
  )

  /**
   * 显式核对旧端口 ID 与上游端口 ID。
   *
   * cell、side、transport、flow、level 均描述目标端口，
   * 转换时逐项与旧 BoardGeometry 的计算结果比较。
   *
   * 当前只接受 level 0。
   */
  final case class Port(
      legacyPortId: String,
      portId: String,
      cell: GridPoint,
      side: Side,
      transport: Transport,
      flow: Flow,
      level: Int
  )

  /**
   * channel 是已经核对的目标配方通道标识。
   *
   * 本记录不假设上游 chainRules 的 JSON 字段名称、嵌套层次、
   * 通道编号规则或配方 ID 命名规则。
   */
  final case class Recipe(
      legacyRecipeId: String,
      recipeId: String,
      channel: String
  )

  final case class RecipeSelection(
      recipeId: String,
      channel: String
  )

  /**
   * 仅包含已经映射至上游命名空间的配置数据。
   *
   * None 与 Some(Map.empty) 保持区别。
   * recipes 保留旧 recipeIds 的原始顺序。
   */
  final case class Selection(
      recipes: Vector[RecipeSelection],
      portPriorities: Option[Map[String, Int]]
  ):
    def isEmpty: Boolean =
      recipes.isEmpty && portPriorities.isEmpty

  /**
   * 由调用方按照固定版本的真实 schema 7 配置格式实现。
   *
   * 实现必须是纯函数，且只编码 Selection 中明确提供的数据。
   * 不得补充进料、供电、库存、指定物品、隐式配方或其他运行状态。
   *
   * encode 和 decode 必须使用同一套经过核对的配置语义。
   * 转换器会验证 decode(encode(selection)) == selection。
   *
   * 附带源码未给出完整 chainRules 格式，因此没有默认实现。
   * 未提供实现时，非空配方和显式 portPriorities 均返回错误。
   */
  trait CheckedConfig:

    def upstreamCommit: String

    def encode(
        definitionId: String,
        rotation: GridRotation,
        selection: Selection
    ): Either[String, JsonObject]

    def decode(
        definitionId: String,
        rotation: GridRotation,
        config: JsonObject
    ): Either[String, Selection]
