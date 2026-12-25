package services.selection.utils

import scala.annotation.tailrec
import services.blueprint.objects.*
import services.registry.objects.*

private[selection] object BoundaryRates:
  def resolve(layout: FactoryLayout, catalog: Catalog, boundaries: List[Route]): Map[String, Map[String, Double]] =
    val devices = layout.devices.map(device => device.id -> device).toMap
    val facilities = catalog.facilities.map(definition => definition.id -> definition).toMap
    val recipes = catalog.recipes.map(recipe => recipe.id -> recipe).toMap
    val materials = catalog.items.map(item => item.id -> item).toMap
    val incoming = layout.routes.flatMap(route => route.to.map(_.device -> route)).groupMap(_._1)(_._2)
    val outgoing = layout.routes.groupBy(_.from.device)
    val supplies = devices.valuesIterator.flatMap { device =>
      facilities.get(device.definition).flatMap(SourceSupply.resolve(device, _, layout.resourceNodes, materials))
        .map(device.id -> _)
    }.toMap

    def capacity(route: Route): Double = if route.medium == Medium.Belt then 30.0 else 120.0

    def cap(rates: Map[String, Double], limit: Double): Map[String, Double] =
      val total = rates.toList.sortBy(_._1).map(_._2).sum
      if total <= limit then rates else rates.view.mapValues(_ * limit / total).toMap

    def collect(start: Route, upstream: Boolean): Map[String, Double] =
      type Path = (Route, Set[String], Double, Option[String])
      type Terminal = (String, String, Double)

      @tailrec
      def visit(pending: List[Path], seen: Set[(String, Option[String])],
          rates: List[Terminal]): List[Terminal] = pending match
        case Nil => rates
        case (route, visited, limit, constraint) :: rest =>
          val end = if upstream then Some(route.from) else route.to
          val filter = List(constraint, devices.get(route.from.device).flatMap(_.portItems.get(route.from.port)),
            route.to.flatMap(ref => devices.get(ref.device).flatMap(_.portItems.get(ref.port)))).flatten.distinct
          val step = for
            ref <- end
            device <- devices.get(ref.device)
            definition <- facilities.get(device.definition)
            if device.enabled && filter.size <= 1 && !visited(route.id) && !seen((route.id, filter.headOption))
          yield
            val supply = supplies.get(device.id)
            val selected = device.recipeIds.flatMap(recipes.get)
            val adjacent = (if upstream then incoming else outgoing).getOrElse(device.id, Nil)
              .filter(_.medium == route.medium)
            val ceiling = limit.min(capacity(route))
            val role = SourceSupply.effectiveRole(device, definition, supply)
            val through = Set(FacilityRole.Splitter, FacilityRole.Merger, FacilityRole.Bridge, FacilityRole.Gate,
              FacilityRole.Tank, FacilityRole.Storage)(role)
            val port = definition.ports.find(_.id == ref.port)
            val possible = adjacent.filter { edge =>
              if role != FacilityRole.Bridge then true
              else
                val opposite = if upstream then edge.to.map(_.port) else Some(edge.from.port)
                port.exists(p => definition.ports.exists(q =>
                  opposite.contains(q.id) && (p.side.ordinal + 2) % 4 == q.side.ordinal))
            }
            val gateFilter = device.gate.flatMap(_.allowedItem)
            val itemFilter = filter.headOption.orElse(gateFilter)
            val compatible = filter.headOption.forall(item => gateFilter.forall(_ == item))
            def permitted(item: String): Boolean =
              itemFilter.forall(_ == item) && materials.get(item).exists(_.medium.contains(route.medium))
            val gateCeiling = device.gate.flatMap(_.observedPeriodMs).filter(_ > 0)
              .fold(ceiling)(ms => ceiling.min(60000.0 / ms))
            val branches = outgoing.getOrElse(device.id, Nil).count(_.medium == route.medium).max(1)
            val flowLimit = if upstream && role == FacilityRole.Splitter then gateCeiling.min(capacity(route) / branches)
              else gateCeiling
            val amounts = selected.flatMap { recipe =>
              val quantities = if upstream then recipe.outputs.map(q => q.item -> q.count)
                else recipe.inputs.flatten.groupMapReduce(_.item)(_.count)(_.max(_)).toList
              quantities.filter { case (item, _) => permitted(item) }.map { case (item, count) =>
                item -> (count * 60000.0 / recipe.durationMs)
              }
            }.groupMapReduce(_._1)(_._2)(_ + _)
            val stock = if upstream then device.outputStock.keySet else device.inputStock.keySet
            val assigned = if stock.nonEmpty then stock else itemFilter.toSet
            val configured = supply.filter(_.items.nonEmpty).map(_.items.toSet).getOrElse(assigned)
            val available = configured.filter(permitted)
            val own = if selected.nonEmpty then amounts
              else if available.isEmpty then Map.empty
              else
                val nominal = supply.fold(ceiling)(value => value.ratePerMin.toDouble / value.items.size.max(1))
                available.iterator.map(_ -> nominal).toMap
            val terminal = cap(own, flowLimit).toList.sortBy(_._1).map { case (item, rate) =>
              (device.id, item, rate)
            }
            val ahead = if through && compatible && possible.nonEmpty then
              possible.map(edge => (edge, visited + route.id, flowLimit, itemFilter))
            else Nil
            (ahead, if compatible && ahead.isEmpty then terminal else Nil, filter.headOption)
          step match
            case Some((ahead, terminal, item)) => visit(rest ++ ahead, seen + ((route.id, item)), terminal ++ rates)
            case None => visit(rest, seen, rates)

      val terms = visit(List((start, Set.empty, capacity(start), None)), Set.empty, Nil)
      val unique = terms.groupMapReduce(term => (term._1, term._2))(_._3)(_.max(_))
      cap(unique.toList.sortBy(_._1).groupMapReduce(_._1._2)(_._2)(_ + _), capacity(start))

    boundaries.map { route =>
      val offered = collect(route, upstream = true)
      val demand = collect(route, upstream = false)
      val compatible = offered.filter { case (item, _) => demand.isEmpty || demand.contains(item) }
      val rates = if offered.nonEmpty then
        compatible.map { case (item, rate) => item -> demand.get(item).fold(rate)(rate.min) }
      else demand
      route.id -> rates
    }.toMap
