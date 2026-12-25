package services.simulation.dense

/** 由静态准入口规则预编译的不可变索引。
  *
  * 拓扑不变时可跨 tick 复用，普通 tick 只检查窗口分组。
  */
final class DenseAdmissionLayout private[dense] (
    val rules: Vector[DenseAdmissionRule]
):
  private val indexes: Vector[Int] =
    rules.indices.toVector

  val portIndexesByDevice: Map[Int, Vector[Int]] =
    indexes.groupBy(index => rules(index).device)

  val portIndexesByWindow: Map[Int, Vector[Int]] =
    indexes.groupBy(index => rules(index).windowSeconds)

  /** 保留上游 Map 首次插入窗口时长的遍历顺序。 */
  val windowGroups: Vector[(Int, Vector[Int])] =
    rules
      .map(_.windowSeconds)
      .distinct
      .map(seconds => seconds -> portIndexesByWindow(seconds))

  /** 上游按端口顺序覆盖设备映射，同设备最后一个准入口作为 source。 */
  val admissionIndexByDevice: Map[Int, Int] =
    indexes.foldLeft(Map.empty[Int, Int]) { (result, index) =>
      result.updated(rules(index).device, index)
    }

  def sourceIndex(device: Int): Int =
    admissionIndexByDevice.getOrElse(device, -1)

  def devicePorts(device: Int): Vector[Int] =
    portIndexesByDevice.getOrElse(device, Vector.empty)

  def initialCounters: Vector[DenseAdmissionCounter] =
    Vector.fill(rules.size)(DenseAdmissionCounter.empty)

  /** targetIndex 由目标端口精确映射得到，不使用目标设备代替。 */
  def resolveMove(
      sourceDevice: Int,
      targetIndex: Int
  ): DenseAdmissionMove =
    DenseAdmissionMove(
      source = sourceIndex(sourceDevice),
      target = targetIndex
    )
