package services.analysis.utils

import io.circe.Json
import services.analysis.objects.*
import services.analysis.objects.apiTypes.AnalysisRequest
import services.simulation.objects.ConditionChange
import services.simulation.objects.apiTypes.ReplayRequest

// Adapter for the public simulation message. Never accept summary-only or packed samples.
private[analysis] object ReplaySource:
  private[analysis] def request(q: AnalysisRequest): ReplayRequest =
    val schedule = q.powerChanges.map(p => ConditionChange(p.atMs, p.device, Some(p.powered), None))
    ReplayRequest(q.revision, q.blueprint, q.seconds, powerChanges = Some(schedule),
      strictBase = Some(q.strictBase), diagnostics = Some(true), compact = Some(false),
      intern = Some(false), summaryOnly = Some(false))

  private[analysis] def decode(revision: Long, record: Json): AnalysisInput =
    val cursor = record.hcursor
    def invalid(reason: String) = AnalysisInput.Rejected(Vector(reason))
    if !cursor.get[Long]("revision").contains(revision) then invalid("分析源 revision 不匹配。")
    else cursor.get[String]("type").toOption match
      case Some("prepared") => record.as[AnalysisHeader].fold(_ => invalid("分析源缺少运行头。"), AnalysisInput.Prepared.apply)
      case Some("frame") =>
        if cursor.downField("frame").downField("aliases").succeeded then invalid("分析源包含未还原的设备引用。")
        else cursor.get[AnalysisFrame]("frame").fold(_ => invalid("分析源帧字段不完整。"), AnalysisInput.Frame.apply)
      case Some("complete") => cursor.get[Long]("transfers").fold(_ => invalid("分析源缺少运输总数。"), AnalysisInput.Complete.apply)
      case Some("rejected") => AnalysisInput.Rejected(cursor.get[Vector[String]]("issues").getOrElse(Vector.empty))
      case _ => invalid("分析源包含不支持的记录。")
