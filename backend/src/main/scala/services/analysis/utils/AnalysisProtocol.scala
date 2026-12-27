package services.analysis.utils

import services.analysis.objects.*
import services.analysis.objects.apiTypes.*

private[analysis] object AnalysisProtocol:
  private[analysis] val capabilities = AnalysisCapabilities(
    protocolVersion = 1,
    blueprintSchemaVersion = 7,
    source = "dense-replay",
    sections = Map("run" -> 1)
  )

  private[analysis] def validate(q: AnalysisRequest): Either[String, Unit] =
    val bp = q.blueprint.hcursor
    val entities = bp.downField("entities")
    val order = bp.get[Vector[String]]("entityOrder").getOrElse(Vector.empty)
    if q.protocolVersion != capabilities.protocolVersion then Left("不支持此分析协议版本。")
    else if q.runId.trim.isEmpty || q.revision < 0 || q.revision > 9007199254740991L then Left("无效的分析运行标识或版本号。")
    else if !bp.get[Int]("schemaVersion").contains(capabilities.blueprintSchemaVersion) then Left("分析需要 Schema 7 蓝图。")
    else if q.seconds <= 0 then Left("分析时长须为正整数秒。")
    else if q.sections.distinct != q.sections || !q.sections.contains("run") ||
        !q.sections.forall(capabilities.sections.contains) then Left("请求须包含 run 且仅能选择已支持的分区，每个分区至多一次。")
    else if order.isEmpty || order.distinct.size != order.size ||
        !entities.keys.exists(_.size == order.size) ||
        !order.forall(id => id.nonEmpty && entities.downField(id).get[String]("id").contains(id)) then
      Left("蓝图实体 ID 和放置顺序不一致或为空。")
    else Right(())

  private[analysis] def reject(q: AnalysisRequest, issues: Vector[String]): AnalysisResponse =
    AnalysisResponse(capabilities.protocolVersion, q.runId, q.revision, AnalysisStatus.Rejected,
      if issues.isEmpty then Vector("仿真拒绝了分析请求。") else issues, Map.empty)
