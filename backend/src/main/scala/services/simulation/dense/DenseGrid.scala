package services.simulation.dense

import io.circe.Json
import io.circe.syntax.*

/** 区域电量按 kW·s 计。用上一拍的功率结算刚结束的区间，再判断当前边界。 */
private[simulation] object DenseGrid:
  final case class Settings(baseKw: Double, stored: Double, autoBackup: Boolean)
  final case class State(cuts: Set[Int], stored: Double, supply: Double, load: Double,
      backupEnd: Long, readyAt: Long, blackout: Boolean):
    def json(tick: Int, rate: Int): Json = Json.obj(
      "stored" -> stored.asJson, "supply" -> supply.asJson, "load" -> load.asJson,
      "blackout" -> blackout.asJson,
      "backupSeconds" -> (math.max(0L, backupEnd - tick).toDouble / rate).asJson,
      "rechargeSeconds" -> (if tick < backupEnd then 0.0 else math.max(0L, readyAt - tick).toDouble / rate).asJson)

  def settings(doc: Json, base: Boolean): Either[String, Option[Settings]] =
    val config = doc.hcursor.downField("aicGrid")
    val generator = doc.hcursor.downField("entities").focus.flatMap(_.asObject).exists(
      _.values.exists(_.hcursor.get[String]("definitionId").contains("power_sta_1")))
    if !config.succeeded then Right(Option.when(base || generator)(Settings(200, 100000, true)))
    else
      (for
        enabled <- config.get[Boolean]("enabled")
        kw <- config.get[Double]("baseKw")
        stored <- config.get[Double]("stored")
        auto <- config.get[Boolean]("autoBackup")
      yield (enabled, kw, stored, auto)).left.map(_ => "地区电网配置不完整").flatMap {
        case (enabled, kw, stored, auto) =>
          Either.cond(kw.isFinite && kw >= 0 && kw <= 10000000 && stored >= 0 && stored <= 100000,
            Option.when(enabled)(Settings(kw, stored, auto)), "基础供电或核心存电超出范围")
      }

private[simulation] final class DenseGrid(assembly: DenseNativeRunAssembly.Assembly,
    schedule: Vector[(Int, String, Boolean)], settings: Option[DenseGrid.Settings]):
  import DenseGrid.State
  private val rate = assembly.recipe.standardTickRate
  private val loads = assembly.runtime.deviceOrder.zipWithIndex.flatMap { case (id, index) =>
    assembly.powerByDevice.get(id).filter(_.status == DensePower.InPowerRange)
      .map(p => (index, p.demand, assembly.topology.devices(id).sourceEntityId))
  }
  private val targets = loads.map((index, _, id) => id -> index).toMap
  private val events = schedule.flatMap { case (tick, entity, on) =>
    targets.get(entity).map(index => tick -> (index, on))
  }.groupMap(_._1)(_._2)
  private val generators = assembly.recipe.channels.filter(_.candidates.exists(_.powerOutput > 0))
  val initial = State(Set.empty, settings.fold(0.0)(_.stored), 0, 0, 0, 0, false)

  def advance(tick: Int, previous: DenseKernelState, last: State): (DenseKernelState, State) =
    val input = previous.recipeTickInput
    val cuts = events.get(tick).fold(last.cuts)(_.foldLeft(last.cuts) {
      case (current, (index, on)) => if on then current - index else current + index
    })
    val next = settings match
      case None => if cuts == last.cuts then last else last.copy(cuts = cuts)
      case Some(cfg) =>
        val stored = math.min(100000.0, math.max(0.0, last.stored + (last.supply - last.load) / rate))
        val load = if tick > 0 && cuts == last.cuts then last.load else
          loads.foldLeft(0.0) { case (sum, (index, kw, _)) => if cuts(index) then sum else sum + kw }
        val supply = generators.foldLeft(cfg.baseKw) { (sum, channel) =>
          val run = input.state.channelStates(channel.index)
          if run.isRunning then sum + channel.candidates(run.recipeIndex).powerOutput else sum
        }
        val depleted = stored <= 0 && supply < load
        val start = depleted && cfg.autoBackup && tick >= last.readyAt
        val end = if start then tick.toLong + 1800L * rate else last.backupEnd
        val ready = if start then end + 43200L * rate else last.readyAt
        State(cuts, stored, supply, load, end, ready, depleted && tick >= end)
    if cuts == last.cuts && next.blackout == last.blackout then (previous, next)
    else
      val devices = loads.foldLeft(input.signals.devices) { case (current, (index, _, _)) =>
        val on = !next.blackout && !cuts(index)
        if current(index).hasPower == on then current
        else current.updated(index, current(index).copy(hasPower = on))
      }
      (previous.copy(recipeTickInput = input.copy(signals = input.signals.copy(devices = devices))), next)
