package services.simulation.dense

import io.circe.Json
import io.circe.syntax.*

private[dense] final case class DenseGrowthPlot(device: CompiledSimulationDevice, channel: Int, definition: DenseGrowthDefinition,
    neighbors: Vector[Int] = Vector.empty, phase: Option[DenseDevicePhase] = None,
    entered: Double = 0, started: Option[Double] = None, deadline: Option[Double] = None,
    progress: Double = 0, effective: Int = 0):
  private val crop = definition.cultivation
  def growing: Boolean = crop.exists(c => phase.exists(s => c.growingStateIds(s.id)))
  def refined: Boolean = crop.exists(c => phase.exists(s => c.refinedStateIds(s.id)))
  def bonus: Double = crop.filter(progress >= _.neighborDurationSeconds)
    .fold(0.0)(_.neighborBonusPerPlot * effective)

  def advance(delta: Double): DenseGrowthPlot =
    crop.filter(_ => growing && effective > 0).fold(this)(c =>
      copy(progress = math.min(c.neighborDurationSeconds, progress + delta)))

  def update(now: Double, completed: Option[String]): Either[String, DenseGrowthPlot] =
    val machine = definition.stateMachine
    @scala.annotation.tailrec
    def loop(plot: DenseGrowthPlot, event: Option[String], remaining: Int): Either[String, DenseGrowthPlot] =
      val edge = plot.phase.flatMap(_.transitions.find(t =>
        if t.kind == DenseTransitionKind.Elapsed then plot.deadline.exists(_ <= now)
        else t.recipeId.exists(event.contains)))
      val target = if plot.phase.isEmpty then Some(machine.initialStateId) else edge.map(_.nextStateId)
      target match
        case None => Right(plot)
        case Some(id) if remaining <= 0 => Left(s"状态瞬时循环 ${device.id}")
        case Some(id) => machine.states.find(_.id == id) match
          case None => Left(s"未知状态 $id")
          case Some(next) =>
            val inherit = edge.exists(_.inheritTimer.contains(true))
            val reset = id == machine.initialStateId
            loop(plot.copy(phase = Some(next), entered = now,
              started = if inherit then plot.started else next.timerDurationSeconds.map(_ => now),
              deadline = if inherit then plot.deadline else next.timerDurationSeconds.map(now + _),
              progress = if reset then 0 else plot.progress,
              effective = if reset then 0 else plot.effective), None, remaining - 1)
    loop(this, completed, machine.states.size + 1)

  private def number(value: Double): Json =
    if value.isValidInt then Json.fromInt(value.toInt) else Json.fromDoubleOrNull(value)

  def fields: Vector[(String, Json)] =
    phase.toVector.map(s => "deviceState" -> Json.obj(
      "stateId" -> s.id.asJson, "enteredAtSeconds" -> number(entered),
      "timerStartedAtSeconds" -> started.map(number).asJson, "endsAtSeconds" -> deadline.map(number).asJson,
      "visualKey" -> s.visualKey.asJson
    )) ++ crop.toVector.map(c => "cultivation" -> Json.obj(
      "neighborProgressSeconds" -> number(progress), "adjacentPlotCount" -> neighbors.size.asJson,
      "effectiveNeighborCount" -> effective.asJson, "yieldBonusRatio" -> number(bonus),
      "isNeighborProgressing" -> (growing && effective > 0 && progress < c.neighborDurationSeconds).asJson
    ))
