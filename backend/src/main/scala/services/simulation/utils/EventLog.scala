package services.simulation.utils

import services.simulation.objects.*

private[simulation] object EventLog:
  private val limit = 512
  private val prefixSize = 128

  def append(history: EventHistory, event: SimulationEvent): EventHistory =
    val entry = history.count -> event
    val first = if history.firstByStatus.contains(event.status) then history.firstByStatus
      else history.firstByStatus.updated(event.status, entry)
    val recent = if history.count < prefixSize then history.recent
      else if history.count < limit then history.recent.enqueue(entry)
      else history.recent.tail.enqueue(entry)
    val bottlenecks = if RunPolicy.bottleneckStates(event.status) then history.bottleneckCount + 1
      else history.bottleneckCount
    EventHistory(history.count + 1, bottlenecks,
      if history.count < prefixSize then event :: history.prefixReversed else history.prefixReversed,
      recent, first, history.lastByStatus.updated(event.status, entry))

  // 用事件序号去重并保持同拍原始顺序。每种状态的首次和末次事件优先于普通尾部事件。
  def retained(history: EventHistory): List[SimulationEvent] =
    val anchors = (history.firstByStatus.valuesIterator ++ history.lastByStatus.valuesIterator)
      .filter(_._1 >= prefixSize).toMap
    val recent = history.recent.toList.filterNot(entry => anchors.contains(entry._1))
      .takeRight(limit - prefixSize - anchors.size)
    history.prefixReversed.reverse ++ (anchors.toList ++ recent).sortBy(_._1).map(_._2)
