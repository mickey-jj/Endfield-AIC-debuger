package services.simulation.dense

import io.circe.{Codec, Json}

/**
 * 固定版上游 topology 的存储视图与传输边编译阶段。
 *
 * 移植边界：
 *
 * 1. DenseTopology 是本阶段唯一的设备、存储组、槽位和端口来源。
 *    synthetic 组由物理拓扑提供，不根据运输格或连接重新推测设备节点。
 * 2. 所附上游片段未包含普通 baseNodeId 的构造处和 compileSlot 实现。
 *    本阶段沿用 addSyntheticNode 展示的节点及槽位 ID 格式，
 *    同时保留 DenseTopology 中的原始槽位 ID 和规范槽位 ID。
 * 3. 未附 StorageSlotDefinition 的完整定义及 inferStorageDomainFromPortGroups。
 *    普通槽位通过 compiledSlotId 引用原声明，synthetic 槽位沿用已编译组的 kind。
 * 4. 不重新编译物理连接、设备优先级、Recipe Channel、运输组件或运行时库存。
 * 5. 物品目录由调用方以不可变 Map 提供，不执行文件读取或其他 IO。
 */
final case class DenseRuntimeNodeTopology(
    schemaVersion: Int,
    blueprintId: String,
    baseId: String,
    deviceOrder: Vector[String],
    nodeOrder: Vector[String],
    nodes: Map[String, DenseCompiledNode],
    nodeIdsByDeviceId: Map[String, Vector[String]],
    nodeBindingsByStorageGroupId: Map[String, DenseStorageGroupNodeBinding],
    boundNodeIdsByPortId: Map[String, Vector[String]],
    slotOrder: Vector[String],
    slots: Map[String, DenseCompiledSlotView],
    slotViewIdsByCompiledSlotId: Map[String, Vector[String]],
    splitLinks: Vector[DenseCompiledViewLink],
    physicalConnectionOrder: Vector[String],
    edgeOrder: Vector[String],
    transferEdges: Map[String, DenseCompiledEdge],
    edgeIdsByOutputPortId: Map[String, Vector[String]],
    edgeIdsByInputPortId: Map[String, Vector[String]],
    edgeIdsByPhysicalConnectionId: Map[String, Vector[String]],
    diagnostics: Vector[DenseRuntimeNodeDiagnostic]
) derives Codec.AsObject:

  def orderedNodes: Vector[DenseCompiledNode] =
    nodeOrder.flatMap(nodes.get)

  def orderedSlots: Vector[DenseCompiledSlotView] =
    slotOrder.flatMap(slots.get)

  def orderedEdges: Vector[DenseCompiledEdge] =
    edgeOrder.flatMap(transferEdges.get)

  def deviceNodes(deviceId: String): Vector[DenseCompiledNode] =
    nodeIdsByDeviceId.getOrElse(deviceId, Vector.empty).flatMap(nodes.get)

  def boundNodes(portId: String): Vector[DenseCompiledNode] =
    boundNodeIdsByPortId.getOrElse(portId, Vector.empty).flatMap(nodes.get)

  def nodeSlots(nodeId: String): Vector[DenseCompiledSlotView] =
    nodes.get(nodeId).toVector.flatMap(_.slotIds).flatMap(slots.get)

  def slotViews(compiledSlotId: String): Vector[DenseCompiledSlotView] =
    slotViewIdsByCompiledSlotId
      .getOrElse(compiledSlotId, Vector.empty)
      .flatMap(slots.get)

  def outgoing(portId: String): Vector[DenseCompiledEdge] =
    edgeIdsByOutputPortId
      .getOrElse(portId, Vector.empty)
      .flatMap(transferEdges.get)

  def incoming(portId: String): Vector[DenseCompiledEdge] =
    edgeIdsByInputPortId
      .getOrElse(portId, Vector.empty)
      .flatMap(transferEdges.get)

  def edgesForConnection(
      physicalConnectionId: String
  ): Vector[DenseCompiledEdge] =
    edgeIdsByPhysicalConnectionId
      .getOrElse(physicalConnectionId, Vector.empty)
      .flatMap(transferEdges.get)

/**
 * viewRole 保持上游的 input-view / output-view 语义。
 *
 * viewKind 额外区分未拆分的 single-view。
 * 未绑定任何端口的普通单节点仍具有 input-view 角色，
 * 但不会因此获得输入物流绑定。
 *
 * storageSlotGroupId 为 DenseTopology 的编译组 ID。
 * sourceStorageSlotGroupId 为设备定义中的原始组 ID。
 */
final case class DenseCompiledNode(
    id: String,
    deviceId: String,
    storageSlotGroupId: String,
    sourceStorageSlotGroupId: String,
    viewRole: String,
    viewKind: String,
    slotIds: Vector[String],
    inputPortIds: Vector[String],
    outputPortIds: Vector[String],
    groupOrder: Double,
    synthetic: Boolean
) derives Codec.AsObject:

  def isSplit: Boolean =
    viewKind != DenseNodeView.Single

  def isInputView: Boolean =
    viewRole == DenseNodeView.Input

  def isOutputView: Boolean =
    viewRole == DenseNodeView.Output

object DenseNodeView:
  val Input: String = "input-view"
  val Output: String = "output-view"
  val Single: String = "single-view"

/**
 * 编译槽位的运行视图。
 *
 * compiledSlotId 指向 DenseTopology.slots。
 * canonicalSlotId 保留物理拓扑阶段的 share-all 规范槽位。
 *
 * initialStateFromSlotId 为 None 表示初始物品为空且初始数量为零。
 * 拆分组只在输出视图继承原始初始库存。
 *
 * capacityOverride 和 domainOverride 仅用于 synthetic 槽位。
 * 普通槽位的容量、锁定、物品域等声明仍由原槽位提供。
 */
final case class DenseCompiledSlotView(
    id: String,
    nodeId: String,
    storageSlotGroupId: String,
    sourceStorageSlotGroupId: String,
    sourceSlotId: String,
    compiledSlotId: Option[String],
    canonicalSlotId: Option[String],
    initialStateFromSlotId: Option[String],
    capacityOverride: Option[Int],
    domainOverride: Option[Int],
    synthetic: Boolean
) derives Codec.AsObject:

  def sourceSlot(topology: DenseTopology): Option[CompiledStorageSlot] =
    compiledSlotId.flatMap(topology.slots.get)

  def canonicalSlot(topology: DenseTopology): Option[CompiledStorageSlot] =
    canonicalSlotId.flatMap(topology.slots.get)

  def initialStateSlot(topology: DenseTopology): Option[CompiledStorageSlot] =
    initialStateFromSlotId.flatMap(topology.slots.get)

  def startsEmpty: Boolean =
    initialStateFromSlotId.isEmpty

/**
 * 仅表示同一存储组拆分后新增的输入视图至输出视图链接。
 * 原蓝图槽位链接继续保留在 DenseTopology.slotLinks。
 */
final case class DenseCompiledViewLink(
    id: String,
    linkType: String,
    sourceSlotIds: Vector[String],
    targetSlotIds: Vector[String],
    targetSlotIdBySourceSlotId: Map[String, String]
) derives Codec.AsObject:

  def targetOf(sourceSlotId: String): Option[String] =
    targetSlotIdBySourceSlotId.get(sourceSlotId)

  def sharesAll: Boolean =
    linkType == "share-all"

  def sharesCapacity: Boolean =
    linkType == "share-cap"

/**
 * 物流方向和配方角色分别保存。
 *
 * 单节点的 ingredientNodeIds 与 productNodeIds 均指向自身。
 * 拆分节点分别由输入视图和输出视图承担对应配方角色。
 */
final case class DenseStorageGroupNodeBinding(
    inputNodeIds: Vector[String],
    outputNodeIds: Vector[String],
    ingredientNodeIds: Vector[String],
    productNodeIds: Vector[String]
) derives Codec.AsObject

object DenseStorageGroupNodeBinding:

  def single(
      nodeId: String,
      hasInputBinding: Boolean,
      hasOutputBinding: Boolean
  ): DenseStorageGroupNodeBinding =
    DenseStorageGroupNodeBinding(
      inputNodeIds = Option.when(hasInputBinding)(nodeId).toVector,
      outputNodeIds = Option.when(hasOutputBinding)(nodeId).toVector,
      ingredientNodeIds = Vector(nodeId),
      productNodeIds = Vector(nodeId)
    )

  def split(
      inputNodeId: String,
      outputNodeId: String
  ): DenseStorageGroupNodeBinding =
    DenseStorageGroupNodeBinding(
      inputNodeIds = Vector(inputNodeId),
      outputNodeIds = Vector(outputNodeId),
      ingredientNodeIds = Vector(inputNodeId),
      productNodeIds = Vector(outputNodeId)
    )

final case class DenseCompiledEdge(
    id: String,
    physicalConnectionId: String,
    sourcePortId: String,
    targetPortId: String,
    sourceNodeId: String,
    targetNodeId: String,
    acceptRule: Json
) derives Codec.AsObject

final case class DenseRuntimeNodeDiagnostic(
    severity: String,
    code: String,
    message: String,
    physicalConnectionId: Option[String],
    sourceNodeId: Option[String],
    targetNodeId: Option[String]
) derives Codec.AsObject
