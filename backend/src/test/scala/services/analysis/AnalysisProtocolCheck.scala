package services.analysis

import io.circe.{Json, JsonObject}
import io.circe.syntax.*
import services.analysis.objects.*
import services.analysis.objects.apiTypes.AnalysisRequest
import services.analysis.utils.{AnalysisEngine, AnalysisProtocol, ReplaySource}

object AnalysisProtocolCheck:
  def main(args: Array[String]): Unit =
    val q = AnalysisRequest(1, "state-test", 7L, Json.obj(), 1, false, Vector.empty, Vector("run"))
    val start = AnalysisInput.Prepared(AnalysisHeader("Accepted", Vector.empty, 1, 1, 1, Vector.empty, Map.empty))
    val frame = AnalysisFrame(0, 0d, 0, 0L, JsonObject.empty, Vector.empty, Vector.empty, None)
    val initial = AnalysisInput.Frame(frame)
    val last = AnalysisInput.Frame(frame.copy(tickNumber = 1, elapsedSimulationSeconds = 1d))
    val end = AnalysisInput.Complete(0L)
    val valid = Vector(start, initial, last, end)
    def report(records: Vector[AnalysisInput]) =
      AnalysisEngine.finish(q, records.foldLeft[AnalysisEngine.State](AnalysisEngine.State.Initial)(AnalysisEngine.step(q.seconds)))
    assert(report(valid).status == AnalysisStatus.Complete)
    val broken = Vector(
      valid.tail, valid.init, valid :+ end, start +: valid, Vector(start, end),
      Vector(start, initial, end), Vector(start, last, end), Vector(start, initial, initial, end),
      valid.updated(3, AnalysisInput.Complete(3L)),
      valid.updated(2, AnalysisInput.Frame(frame.copy(tickNumber = 1))),
      valid.updated(1, AnalysisInput.Frame(frame.copy(transferCount = 1))),
      valid.updated(1, AnalysisInput.Frame(frame.copy(totalTransfers = 1))),
      valid.updated(2, AnalysisInput.Rejected(Vector("stopped")))
    )
    broken.foreach { records =>
      val r = report(records)
      assert(r.status == AnalysisStatus.Rejected && r.sections.isEmpty && r.issues.nonEmpty)
    }
    val raw = Json.obj("revision" -> 7.asJson, "type" -> "frame".asJson, "frame" -> frame.asJson)
    assert(ReplaySource.decode(7, raw) == initial)
    assert(ReplaySource.decode(8, raw).isInstanceOf[AnalysisInput.Rejected])
    assert(ReplaySource.decode(7, raw.mapObject(_.add("type", "delta".asJson))).isInstanceOf[AnalysisInput.Rejected])
    val packed = raw.mapObject(_.add("frame", frame.asJson.mapObject(_.add("aliases", Json.obj()))))
    assert(ReplaySource.decode(7, packed).isInstanceOf[AnalysisInput.Rejected])
    assert(AnalysisProtocol.capabilities.sections.keySet == report(valid).sections.keySet)
    println("PASS analysis protocol integrity and replay adaptation")
