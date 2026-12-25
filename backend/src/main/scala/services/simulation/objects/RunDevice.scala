package services.simulation.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.blueprint.objects.{Device, Route, SourceSupply}
import services.registry.objects.{FacilityDef, MachineMode, PortType, Recipe}

private[simulation] final case class RunDevice(
  device: Device,
  definition: FacilityDef,
  recipes: List[Recipe],
  capacity: Int,
  inputs: List[Route],
  outputs: List[Route],
  supply: Option[SourceSupply],
  recipeInputs: Map[String, List[Map[String, Int]]],
  recipeOutputs: Map[String, Map[String, Int]],
  modes: List[MachineMode],
  defaultPortPriorities: Map[String, Int] = Map.empty
):
  lazy val byRecipe: Map[String, Recipe] = recipes.map(r => r.id -> r).toMap
  lazy val acceptedItems: Set[String] = recipeInputs.valuesIterator.flatten.flatMap(_.keys).toSet
  lazy val channelCount: Int = modes.map(_.channels).maxOption.getOrElse(1)
  lazy val shared: Boolean = modes.exists(_.shared)
  lazy val clearThreshold: Option[Int] = modes.flatMap(_.clearThreshold).minOption

  def fits(stock: Map[String, Int], additions: Map[String, Int], network: RunNetwork, input: Boolean): Boolean =
    val newItems = additions.keySet -- stock.keySet
    if newItems.isEmpty then true
    else
      def phase(item: String): Int = network.items(item).phase match
        case "固态" => 1
        case "液态" => 2
        case "气态" => 4
        case _ => 0
      val occupied = (stock.keySet ++ newItems).toList.map(phase)
      // For each subset of phases, count slots capable of taking at least one of them.
      modes.exists { mode =>
        val slots = if input then mode.inputDomains else mode.outputDomains
        occupied.size <= slots.size && (1 to 7).forall { mask =>
          occupied.count(domain => (domain & mask) != 0) <= slots.count(domain => (domain & mask) != 0)
        }
      }

  private def groups(direction: PortType, connections: List[(String, Route)]): List[PortGroup] =
    val priorities = device.portPriorities.getOrElse(defaultPortPriorities)
    val connected = connections.groupMap(_._1)(_._2)
    val entries = definition.ports.filter(_.direction == direction).flatMap { port =>
      val wires = connected.getOrElse(port.id, Nil).filter(_.medium == port.medium)
      val priority = priorities.get(port.id).filter(value => value >= 1 && value <= 9).getOrElse(5)
      Option.when(wires.nonEmpty)((port.medium, priority) -> wires)
    }
    val grouped = entries.groupMap(_._1)(_._2)
    entries.map(_._1).distinct.sortBy(_._2).map { case (medium, priority) =>
      PortGroup(direction, medium, priority, grouped((medium, priority)))
    }

  lazy val inputGroups: List[PortGroup] =
    groups(PortType.Input, inputs.flatMap(route => route.to.map(ref => ref.port -> route)))

  lazy val outputGroups: List[PortGroup] =
    groups(PortType.Output, outputs.filter(_.to.nonEmpty).map(route => route.from.port -> route))

private[simulation] object RunDevice:
  given Codec.AsObject[RunDevice] = deriveCodec[RunDevice]
