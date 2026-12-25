package services.simulation.api

import cats.effect.IO
import io.circe.{Codec, Decoder, Encoder, Json}
import io.circe.generic.semiauto.deriveCodec
import java.sql.Connection
import services.blueprint.api.DiagnoseBlueprintMessage
import services.blueprint.objects.{Issue, Severity, Verdict}
import services.blueprint.objects.apiTypes.DiagnoseRequest
import services.registry.objects.Catalog
import services.simulation.dense.{DenseCanvasDocument, DenseCanvasMapping, DenseCanvasReport, DenseSimulation}
import services.simulation.objects.apiTypes.{CanvasSimulationResult, SimulateRequest}
import services.system.api.APIMessage

/**
 * 旧主画布蓝图的 dense 仿真入口。
 *
 * 建校验仍由 blueprint 服务完成（占格、介质、线路几何），通过后走
 * DenseCanvasDocument 整板镜像转换进 dense 内核逐拍推进，响应是
 * dense 原生采样时间线与详情帧。旧内核的线路队首模型、双相序对照
 * 与手写优先级启发式不再参与本入口；portCursor、cellDelayMs、order
 * 仅作兼容接收，在假设中注明已不生效。
 */
final case class SimulateBlueprintMessage(request: SimulateRequest, catalog: Catalog,
    virtualDefinitions: Set[String] = Set.empty) extends APIMessage[CanvasSimulationResult]:

  def plan(connection: Option[Connection]): IO[CanvasSimulationResult] =
    DiagnoseBlueprintMessage(DiagnoseRequest(request.revision, request.layout, allowDraft = true), catalog,
      virtualDefinitions).plan(connection).flatMap { checked =>
      if checked.issues.exists(_.severity == Severity.Reject) then
        IO.pure(SimulateBlueprintMessage.result(request, checked.issues, Verdict.Rejected, None))
      else
        SimulateBlueprintMessage.denseRun(catalog, request, checked.issues).map {
          case Right(outcome) =>
            val combined = checked.issues ++
              outcome.issues.toList.map(SimulateBlueprintMessage.asIssue)
            SimulateBlueprintMessage.result(request, combined,
              SimulateBlueprintMessage.verdictOf(outcome.issues), Some(outcome))
          case Left(error) =>
            val issue = Issue("ENGINE-01", Severity.Reject, error, None, None)
            SimulateBlueprintMessage.result(request, checked.issues :+ issue, Verdict.Rejected, None)
        }
    }

object SimulateBlueprintMessage:
  given (using Encoder[SimulateRequest], Decoder[SimulateRequest],
      Encoder[Catalog], Decoder[Catalog]): Codec.AsObject[SimulateBlueprintMessage] =
    deriveCodec[SimulateBlueprintMessage]

  private def denseRun(catalog: Catalog, request: SimulateRequest, existing: List[Issue])
      : IO[Either[String, DenseCanvasReport.Outcome]] =
    denseRun(catalog, request, existing, None, None)

  /** 带回调入口：fold 期间把采样与详情帧推给调用方（流式前端用）。 */
  private def denseRun(
      catalog: Catalog,
      request: SimulateRequest,
      existing: List[Issue],
      onSample: Option[Json => Unit],
      onFrame: Option[((Int, Json)) => Unit]
  ): IO[Either[String, DenseCanvasReport.Outcome]] =
    (for
      denseJson <- DenseSimulation.catalog
      mapping = DenseCanvasMapping.derive(catalog, denseJson)
      outcome <- DenseCanvasReport.run(
        DenseCanvasReport.Request(request.revision, request.layout, request.options.seconds),
        catalog, denseJson, mapping, request.options.changes,
        onSample = onSample, onFrame = onFrame)
    yield outcome).attempt.map {
      case Right(outcome) => Right(outcome)
      case Left(failure) =>
        val detail = Option(failure.getMessage).filterNot(_.isBlank)
          .getOrElse(failure.getClass.getSimpleName)
        Left(s"dense 仿真失败：$detail")
    }

  private def asIssue(canvas: DenseCanvasDocument.CanvasIssue): Issue =
    val severity = canvas.severity match
      case "Reject"  => Severity.Reject
      case "Pending" => Severity.Pending
      case _         => Severity.Pending
    // element 带设备 id，详情与合规面板的「定位」按钮据此跳转。
    Issue(canvas.rule, severity, canvas.message, None, canvas.device)

  private def verdictOf(issues: Vector[DenseCanvasDocument.CanvasIssue]): Verdict =
    if issues.exists(_.severity == "Reject") then Verdict.Rejected
    else if issues.exists(_.severity == "Pending") then Verdict.Pending
    else Verdict.Accepted

  private def result(request: SimulateRequest, issues: List[Issue], verdict: Verdict,
      outcome: Option[DenseCanvasReport.Outcome]): CanvasSimulationResult =
    val merged = issues.distinct
    CanvasSimulationResult(
      revision = request.revision,
      verdict = verdict.toString,
      issues = merged,
      baseId = outcome.map(_.baseId).getOrElse(""),
      seconds = request.options.seconds,
      engine = "dense",
      timeline = outcome.map(_.timeline.toList).getOrElse(Nil),
      events = outcome.map { value =>
        value.events.toList
      }.getOrElse(Nil),
      sampleIntervalMs = outcome.map(_.sampleIntervalMs).getOrElse(500L),
      clockMs = outcome.map(_.clockMs).getOrElse(request.options.seconds * 1000L),
      detailStride = outcome.map(_.detailStride).getOrElse(0),
      detailFrames = outcome.map(_.detailFrames.map { case (_, frame) => frame }.toList).getOrElse(Nil),
      transfers = outcome.map(_.transferCount).getOrElse(0L),
      supplyRates = outcome.map(_.supplyRates).getOrElse(Map.empty),
      routeCount = outcome.map(_.routes.size).getOrElse(0),
      assumptions = assumptions(request)
    )

  private def assumptions(request: SimulateRequest): List[String] =
    val base = List(
      "仿真由 dense 内核（对齐上游 IndustrialPlanner 固定版）逐拍推进，每秒 4 拍。",
      "旧布局整板垂直镜像转换；旧目录端口相对游戏目录上下镜像，转换已按镜像口径映射端口与线路。",
      "供电由协议核心与供电桩范围决定；options.changes 与 powerOff 以定时供电计划表达。",
      "自定义产速仅矿机／供货源以 cheat 速率表达；水泵与气泵按配方原生速率。",
      "portCursor、cellDelayMs、order 为旧内核兼容字段，dense 路径不使用。"
    )
    base

  /** 流式入口：诊断与转换先行完成并写出 prepared 行（先报错再运行），
    * 随后 fold 把采样与详情帧逐条追加到进度文件（后台运算与前台显示
    * 同步）。最终 out 仍是完整 CanvasSimulationResult，收尾解析不变。
    *
    * 进度文件为 JSONL，每行一个对象：
    *   {"type":"prepared","verdict":...,"issues":[...],"baseId":...,
    *    "clockMs":...,"sampleIntervalMs":...,"detailStride":...}
    *   {"type":"sample","sample":{...}}
    *   {"type":"frame","tick":N,"frame":{...}}
    */
  def planStreaming(
      request: SimulateRequest,
      catalog: Catalog,
      progressPath: java.nio.file.Path
  ): IO[CanvasSimulationResult] =
    import io.circe.syntax.*
    def append(line: Json): Unit =
      FilesAppend.appendLine(progressPath, line.noSpaces)
    def preparedLine(verdict: String, issues: List[Issue], baseId: String, clockMs: Long): Unit =
      append(Json.obj(
        "type" -> Json.fromString("prepared"),
        "verdict" -> Json.fromString(verdict),
        "issues" -> issues.asJson,
        "baseId" -> Json.fromString(baseId),
        "clockMs" -> Json.fromLong(clockMs)))
    DiagnoseBlueprintMessage(
      DiagnoseRequest(request.revision, request.layout, allowDraft = true), catalog,
      Set.empty).plan(None).flatMap { checked =>
      if checked.issues.exists(_.severity == Severity.Reject) then
        preparedLine(Verdict.Rejected.toString, checked.issues, "", 0L)
        IO.pure(result(request, checked.issues, Verdict.Rejected, None))
      else
        for
          denseJson <- DenseCanvasReport.catalog
          mapping = DenseCanvasMapping.derive(catalog, denseJson)
          prepared <- IO {
            DenseCanvasDocument.convert(request.layout, catalog, denseJson, mapping) match
              case Right(converted) =>
                // 转换问题（配方/端口/状态映射）在长计算开始前先行报出。
                preparedLine(Verdict.Pending.toString, checked.issues, converted.baseId,
                  request.options.seconds * 1000L)
                Right(())
              case Left(error) =>
                preparedLine(Verdict.Rejected.toString,
                  List(Issue("ENGINE-01", Severity.Reject, error, None, None)), "", 0L)
                Left(s"dense 仿真失败：$error")
          }
          outcome <- prepared match
            case Left(error) =>
              IO.pure(Left(error): Either[String, Nothing])
            case Right(_) =>
              denseRun(catalog, request, checked.issues,
                Some(sample => append(Json.obj(
                  "type" -> Json.fromString("sample"), "sample" -> sample))),
                Some((tick, frame) => append(Json.obj(
                  "type" -> Json.fromString("frame"), "tick" -> Json.fromInt(tick),
                  "frame" -> frame))))
        yield outcome match
          case Right(value) =>
            val combined = checked.issues ++ value.issues.toList.map(asIssue)
            result(request, combined, verdictOf(value.issues), Some(value))
          case Left(error) =>
            val issue = Issue("ENGINE-01", Severity.Reject, error, None, None)
            result(request, checked.issues :+ issue, Verdict.Rejected, None)
    }

  private object FilesAppend:
    def appendLine(path: java.nio.file.Path, line: String): Unit =
      import java.nio.charset.StandardCharsets
      import java.nio.file.{Files, StandardOpenOption}
      Files.writeString(path, line + "\n", StandardCharsets.UTF_8,
        StandardOpenOption.CREATE, StandardOpenOption.APPEND)
