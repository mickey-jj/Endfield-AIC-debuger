package services.simulation.dense

/** 单个投影候选的静态作用域。运行时按 programId 与矩形合并同一区域。 */
final case class DenseRangeProjection(
    channelIndex: Int,
    candidateIndex: Int,
    programId: String,
    side: Int,
    origin: GridPoint,
    size: GridRectSize,
    cells: Vector[Vector[Int]]
)
