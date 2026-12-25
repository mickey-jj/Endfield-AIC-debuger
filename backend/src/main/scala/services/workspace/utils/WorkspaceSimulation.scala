package services.workspace.utils

import cats.effect.IO
import io.circe.Json
import io.circe.JsonObject
import scala.collection.immutable.{Map, Vector}
import services.blueprint.objects.*
import services.blueprint.objects.apiTypes.DiagnoseRequest
import services.blueprint.utils.BlueprintChecks
import services.registry.objects.Catalog
import services.simulation.dense.{DenseCanvasDocument, DenseCanvasMapping, DenseCanvasReport}
import services.simulation.objects.*
import services.workspace.objects.*

/**
 * dense 工作区路径：基地按列表顺序逐个进入 dense 内核逐拍推进，
 * 共享仓以「入仓/出仓增量」在基地间结转。共享池在首个基地按存量
 * 播种（游戏口径：初始物品放在实体槽位，share-all 链接共享整池），
 * 之后每个基地读取上一基地结算后的池值。同拍跨基地争用不在本路径
 * 建模（与旧内核的顺序结算一致）。
 */
private[workspace] object WorkspaceSimulation:
  private val defaultOptions = RunOptions(30, PhaseOrder.DrainFirst, None, None, Nil)
  private val regionalKey = "regional"
  private val coreDefs = Set("sp_hub_1", "sp_sub_hub_1")

  private def bindRegional(base: BaseInstance, shared: Warehouse): FactoryLayout =
    val layout = WorkspaceRegions.normalize(base)
    val boundDevices = layout.devices.map { d =>
      val needsRegional = Set("unloader_1", "loader_1", "sp_hub_1", "sp_sub_hub_1")(d.definition)
      if needsRegional && d.store.isEmpty then d.copy(store = Some(regionalKey))
      else d
    }
    layout.copy(
      devices = boundDevices,
      warehouses = layout.warehouses + (regionalKey -> shared)
    )

  def diagnose(request: WorkspaceRequest, catalog: Catalog): WorkspaceDiagnosis =
    val workspace = request.workspace
    val options = request.options.getOrElse(defaultOptions)
    val clockIssues =
      if options.seconds <= 0 then
        List(Issue("CLOCK-01", Severity.Reject, "仿真秒数必须为正整数。", None, None))
      else Nil
    val baseDiagPairs = workspace.bases.map { base =>
      val normalized = bindRegional(base, workspace.sharedWarehouse)
      val baseDiag = BlueprintChecks.diagnose(DiagnoseRequest(request.revision, normalized, allowDraft = true), catalog, Set.empty)
      val coreCount = normalized.devices.count(d => coreDefs(d.definition))
      val coreIssue =
        if coreCount == 0 && !Set("wuling_agricultural_land", "wuling_yuanyuan_zhuang")(base.templateId) then
          List(Issue("CORE-01", Severity.Warning, s"基地「${base.name}」尚未放置协议核心或次级核心。", None, None))
        else if coreCount > 1 then
          List(Issue("CORE-01", Severity.Reject, s"基地「${base.name}」存在多台协议核心（$coreCount 台），每个基地仅允许 1 台。", None, None))
        else Nil
      val mergedIssues = baseDiag.issues ++ coreIssue
      val verdict =
        if mergedIssues.exists(_.severity == Severity.Reject) then Verdict.Rejected
        else if mergedIssues.exists(_.severity == Severity.Pending) then Verdict.Pending
        else Verdict.Accepted
      base.id -> baseDiag.copy(verdict = verdict, issues = mergedIssues)
    }
    val diagMap = baseDiagPairs.toMap
    val duplicateBaseIds =
      if workspace.bases.map(_.id).distinct.size != workspace.bases.size then
        List(Issue("WS-01", Severity.Reject, "工作区存在重复的基地 ID。", None, None))
      else Nil
    val emptyWorkspace =
      if workspace.bases.isEmpty then
        List(Issue("WS-01", Severity.Reject, "工作区至少需要包含 1 个基地。", None, None))
      else Nil
    val globalIssues = duplicateBaseIds ++ emptyWorkspace ++ WorkspaceRegions.issues(workspace) ++ clockIssues
    val allVerdicts = diagMap.values.map(_.verdict).toList
    val verdict =
      if globalIssues.exists(_.severity == Severity.Reject) || allVerdicts.contains(Verdict.Rejected) then Verdict.Rejected
      else if globalIssues.exists(_.severity == Severity.Pending) || allVerdicts.contains(Verdict.Pending) then Verdict.Pending
      else Verdict.Accepted
    WorkspaceDiagnosis(request.revision, catalog.version, verdict, diagMap, globalIssues)

  private final case class Run(
      base: BaseInstance,
      outcome: Option[DenseCanvasReport.Outcome],
      poolTimeline: Vector[Json],
      deposits: Map[String, Long],
      draws: Map[String, Long],
      poolAfter: Map[String, Long],
      powerDemandKw: Double,
      pendingCount: Int,
      events: Vector[Json],
      offsetMs: Long
  )

  def simulate(
      request: WorkspaceRequest,
      catalog: Catalog,
      denseCatalog: Json,
      mapping: DenseCanvasMapping.Mapping
  ): IO[WorkspaceSimulationResult] =
    val workspace = request.workspace
    val options = request.options.getOrElse(defaultOptions)
    val seconds = options.seconds
    val diagnosis = diagnose(request, catalog)
    val runnable = diagnosis.verdict != Verdict.Rejected && seconds > 0
    val capacity = workspace.sharedWarehouse.capacityByItem

    def runBase(base: BaseInstance, pool: Map[String, Long], offsetMs: Long): IO[(Run, Map[String, Long])] =
      if !runnable || base.layout.devices.isEmpty then
        // 空基地（如农田、缘缘庄占位）没有可编译设备，直接给出空报告。
        IO.pure((Run(base, None, Vector.empty, Map.empty, Map.empty,
          pool.view.mapValues(_.toLong).toMap, 0.0, 0, Vector.empty, offsetMs), pool))
      else
        val shared = Warehouse(capacityByItem = capacity, stock = pool.view.mapValues(_.toInt).toMap)
        val layout = bindRegional(base, shared)
        DenseCanvasReport.run(
          DenseCanvasReport.Request(request.revision, layout, seconds),
          catalog, denseCatalog, mapping, Nil, pool
        ).map { outcome =>
          val items = pool.keySet ++ outcome.warehouseDeposits.keySet ++ outcome.warehouseDraws.keySet
          val poolAfter = items.map { item =>
            item -> (pool.getOrElse(item, 0L) + outcome.warehouseDeposits.getOrElse(item, 0L) -
              outcome.warehouseDraws.getOrElse(item, 0L))
          }.toMap
          val run = Run(base, Some(outcome), outcome.poolTimeline,
            outcome.warehouseDeposits, outcome.warehouseDraws, poolAfter,
            outcome.totalPowerDemandKw, outcome.issues.count(_.severity == "Pending"),
            outcome.events, offsetMs)
          (run, poolAfter)
        }

    val runsIO = workspace.bases.foldLeft(IO.pure((Vector.empty[Run],
      workspace.sharedWarehouse.stock.view.mapValues(_.toLong).toMap))) {
      (acc, base) =>
        for
          (done, pool) <- acc
          (run, nextPool) <- runBase(base, pool, done.size.toLong * seconds.toLong * 1000L)
        yield (done :+ run, nextPool)
    }.map { case (runs, _) => runs }

    runsIO.map { runs =>
      val reports = runs.map { run =>
        val base = run.base
        val diag = diagnosis.baseDiagnoses(base.id)
        val canvasIssues = run.outcome.map(_.issues).getOrElse(Vector.empty)
        val issues = diag.issues ++ canvasIssues.map { canvas =>
          val severity = canvas.severity match
            case "Reject"  => Severity.Reject
            case "Pending" => Severity.Pending
            case _         => Severity.Pending
          Issue(canvas.rule, severity, canvas.message, None, canvas.device)
        } ++
          (if run.outcome.isDefined then
            List(Issue("POWER-02", Severity.Pending,
              "发电功率沿用旧口径估算（热能池 × 50kW），dense 内核只建模供电覆盖与需求。", None, None))
          else Nil)
        val verdict =
          if issues.exists(_.severity == Severity.Reject) then Verdict.Rejected
          else if issues.exists(_.severity == Severity.Pending) then Verdict.Pending
          else Verdict.Accepted
        val merged = diag.copy(verdict = verdict, issues = issues)
        val layout = bindRegional(base, Warehouse(capacityByItem = capacity, stock = Map.empty))
        val facilitiesMap = catalog.facilities.map(f => f.id -> f).toMap
        val powerLoad = layout.devices.filter(_.enabled)
          .map(d => facilitiesMap.get(d.definition).flatMap(_.power).getOrElse(0)).sum
        val powerGen = base.powerBonusKw +
          layout.devices.count(d => d.enabled && d.definition == "power_sta_1") * 50
        val traceJson = run.outcome.map(DenseCanvasReport.adapterTrace)
        val throughput = run.outcome.flatMap(_.finalFrame).map { frame =>
          frame.hcursor.downField("warehouseStats").downField("items").focus
            .flatMap(_.asObject).getOrElse(JsonObject.empty).toVector
        }.getOrElse(Vector.empty)
        val producedPerMin = throughput.flatMap { case (item, entry) =>
          entry.hcursor.get[Long]("producedPerMinute").toOption.collect {
            case v if v > 0 => item -> v.toDouble
          }
        }.toMap
        val consumedPerMin = throughput.flatMap { case (item, entry) =>
          entry.hcursor.get[Long]("consumedPerMinute").toOption.collect {
            case v if v > 0 => item -> v.toDouble
          }
        }.toMap
        val blockedCount = run.outcome.flatMap(_.timeline.lastOption).map { sample =>
          val devices = sample.hcursor.downField("devices").focus
            .flatMap(_.asObject).getOrElse(JsonObject.empty).toVector
          val blockedDevices = devices.count { case (_, device) =>
            device.hcursor.downField("channels").focus
              .flatMap(_.asObject).getOrElse(JsonObject.empty).toVector.exists { case (_, channel) =>
                channel.hcursor.get[String]("state").toOption.contains("waiting-output")
              }
          }
          val routes = sample.hcursor.downField("routes").focus
            .flatMap(_.asObject).getOrElse(JsonObject.empty).toVector
          val blockedRoutes = routes.count { case (_, route) =>
            val items = route.hcursor.downField("items").focus.flatMap(_.asArray).getOrElse(Vector.empty)
            val occupied = route.hcursor.downField("occupied").focus.flatMap(_.asArray).getOrElse(Vector.empty)
            items.nonEmpty && items.size == occupied.size &&
              occupied.forall(c => c.hcursor.get[Long]("count").toOption.getOrElse(0L) > 0L)
          }
          blockedDevices + blockedRoutes
        }.getOrElse(0)
        BaseSimulationReport(
          base.id, base.name, layout.width, layout.height, layout.devices.size, layout.routes.size,
          powerLoad, powerGen, blockedCount, merged, traceJson, Nil,
          producedPerMin, consumedPerMin
        )
      }.toList

      val globalProd = sumDoubleMaps(reports.map(_.actualProducedPerMin))
      val globalCons = sumDoubleMaps(reports.map(_.actualConsumedPerMin))
      val allItems = (globalProd.keySet ++ globalCons.keySet).toList.sorted
      val globalNet = allItems.map(item => item -> (globalProd.getOrElse(item, 0.0) - globalCons.getOrElse(item, 0.0))).toMap

      val timeline = runs.flatMap { run =>
        run.poolTimeline.map { entry =>
          val atMs = entry.hcursor.get[Long]("atMs").toOption.getOrElse(0L) + run.offsetMs
          val stock = entry.hcursor.downField("stock").focus.flatMap(_.asObject)
            .getOrElse(JsonObject.empty).toVector.flatMap { case (item, value) =>
            value.as[Long].toOption.map(item -> _)
          }.toMap
          FlowSample(atMs, Map.empty, Map.empty, run.deposits, stock, Map.empty)
        }
      }.toList

      val bottleneckTotal = runs.map { run =>
        run.events.count(_.hcursor.get[String]("status").toOption.contains("OutputBlocked"))
      }.sum
      val bottlenecks = runs.flatMap { run =>
        val events = run.events.flatMap { event =>
          for
            status <- event.hcursor.get[String]("status").toOption if status == "OutputBlocked"
            device <- event.hcursor.get[String]("device").toOption
            atMs <- event.hcursor.get[Long]("atMs").toOption
          yield WorkspaceBottleneck(run.base.id, run.base.name, device, atMs + run.offsetMs,
            status, None, event.hcursor.get[String]("details").toOption.getOrElse(""))
        }
        if events.size <= 6 then events
        else events.take(3) ++ events.takeRight(3)
      }.sortBy(_.atMs).toList

      val finalPool = runs.lastOption.map(_.poolAfter)
        .getOrElse(workspace.sharedWarehouse.stock.view.mapValues(_.toLong).toMap)

      WorkspaceSimulationResult(
        revision = request.revision,
        ruleVersion = catalog.version,
        verdict = diagnosis.verdict,
        seconds = seconds,
        bases = reports,
        globalProducedPerMin = globalProd,
        globalConsumedPerMin = globalCons,
        globalNetPerMin = globalNet,
        totalPowerLoadKw = reports.map(_.powerLoadKw).sum,
        totalPowerGenKw = reports.map(_.powerGenKw).sum,
        finalWarehouse = Warehouse(capacityByItem = capacity,
          stock = finalPool.view.mapValues(_.toInt).toMap),
        warehouseTimeline = timeline,
        bottlenecks = bottlenecks,
        globalIssues = diagnosis.globalIssues,
        bottleneckCount = bottleneckTotal,
        bottlenecksTruncated = bottleneckTotal > bottlenecks.size
      )
    }

  private def sumDoubleMaps(maps: Iterable[Map[String, Double]]): Map[String, Double] =
    maps.foldLeft(Map.empty[String, Double]) { (acc, m) =>
      m.foldLeft(acc) { case (inner, (k, v)) => inner.updated(k, inner.getOrElse(k, 0.0) + v) }
    }

  /** 内核异常时的整区拒绝结果：保留诊断，附错误问题。 */
  def rejectedResult(request: WorkspaceRequest, catalog: Catalog, message: String)
      : WorkspaceSimulationResult =
    val diagnosis = diagnose(request, catalog)
    val issue = Issue("ENGINE-01", Severity.Reject, message, None, None)
    val seconds = request.options.getOrElse(defaultOptions).seconds
    val reports = request.workspace.bases.map { base =>
      BaseSimulationReport(base.id, base.name, 0, 0, 0, 0, 0, 0, 0,
        diagnosis.baseDiagnoses(base.id), None, Nil, Map.empty, Map.empty)
    }.toList
    WorkspaceSimulationResult(
      revision = request.revision,
      ruleVersion = catalog.version,
      verdict = Verdict.Rejected,
      seconds = seconds,
      bases = reports,
      globalProducedPerMin = Map.empty,
      globalConsumedPerMin = Map.empty,
      globalNetPerMin = Map.empty,
      totalPowerLoadKw = 0,
      totalPowerGenKw = 0,
      finalWarehouse = Warehouse(capacityByItem = 0, stock = Map.empty),
      warehouseTimeline = Nil,
      bottlenecks = Nil,
      globalIssues = diagnosis.globalIssues :+ issue,
      bottleneckCount = 0,
      bottlenecksTruncated = false
    )
