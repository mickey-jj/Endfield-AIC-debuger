package services.analysis.utils

import io.circe.syntax.*
import services.analysis.objects.*
import services.analysis.objects.apiTypes.{AnalysisRequest, AnalysisResponse}

// Pure per-run fold. Reading is the extension point for future immutable module states.
// Keep only the header and cursor. No frame history or process-wide mutable session.
private[analysis] object AnalysisEngine:
  private[analysis] enum State:
    case Initial
    case Reading(header: AnalysisHeader, nextTick: Int, transfers: Long)
    case Ended(header: AnalysisHeader, count: Int, transfers: Long)
    case Failed(issues: Vector[String])

  import State.*

  private def invalid(message: String): State = Failed(Vector(message))

  private[analysis] def step(seconds: Int)(state: State, input: AnalysisInput): State =
    (state, input) match
      case (failed: Failed, _) => failed
      case (_: Ended, _) => invalid("分析源在结束记录后仍有数据。")
      case (_, AnalysisInput.Rejected(issues)) => Failed(issues)
      case (Initial, AnalysisInput.Prepared(h)) =>
        if h.stride != 1 || h.rate <= 0 || h.lastTick < 1 || h.lastTick == Int.MaxValue ||
            h.lastTick != seconds.toLong * h.rate || !Set("Accepted", "Pending").contains(h.verdict) then
          invalid("分析时钟、时长或运行状态无效。")
        else Reading(h, 0, 0L)
      case (Reading(h, next, total), AnalysisInput.Frame(f)) =>
        if f.tickNumber != next || next > h.lastTick || f.elapsedSimulationSeconds != next.toDouble / h.rate then
          invalid("分析帧顺序或时刻不连续。")
        else if f.transferCount != f.transfers.size || f.totalTransfers != total + f.transfers.size ||
            f.totalTransfers > 9007199254740991L then invalid("分析帧运输计数不一致。")
        else Reading(h, next + 1, f.totalTransfers)
      case (Reading(h, count, total), AnalysisInput.Complete(n)) =>
        if count != h.lastTick + 1 || total != n then invalid("分析流缺少终帧或累计运输数不一致。")
        else Ended(h, count, total)
      case _ => invalid("分析流缺少准备记录或重复准备。")

  // Publish only after normal EOF. A terminal marker followed by another record is not a valid result.
  private[analysis] def finish(q: AnalysisRequest, state: State): AnalysisResponse =
    state match
      case Ended(h, count, total) =>
        val v = AnalysisProtocol.capabilities
        val run = RunManifest(h.verdict, q.strictBase, q.seconds, h.rate, 0, h.lastTick, count, total,
          q.blueprint.hcursor.downField("entities").keys.fold(0)(_.size))
        AnalysisResponse(v.protocolVersion, q.runId, q.revision, AnalysisStatus.Complete, h.issues,
          Map("run" -> AnalysisSection(v.sections("run"), run.asJson)))
      case Failed(issues) => AnalysisProtocol.reject(q, issues)
      case _ => AnalysisProtocol.reject(q, Vector("分析流在完成前中断。"))
