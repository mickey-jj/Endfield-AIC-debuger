package services.blueprint.objects

import io.circe.Codec
import io.circe.generic.semiauto.deriveCodec
import services.registry.objects.{FacilityDef, FacilityRole, Material, PortType}

final case class SourceSupply(ratePerMin: Int, items: List[String])

object SourceSupply:
  given Codec.AsObject[SourceSupply] = deriveCodec

  val gases: Set[String] = Set("item_gas_xiranite", "item_gas_inert")
  val maxRatePerMin = 100000

  def isCore(definition: FacilityDef): Boolean =
    Set("sp_hub_1", "sp_sub_hub_1")(definition.id)

  def storagePhase(definition: FacilityDef): Option[String] = definition.id match
    case "storager_1" | "storager_nop_1" | "sp_hub_1" | "sp_sub_hub_1" => Some("固态")
    case "liquid_storager_1" | "liquid_storager_nop_1" => Some("液态")
    case "gas_storager_1" => Some("气态")
    case _ => None

  def capacity(device: Device, definition: FacilityDef): Option[Int] =
    val default = storagePhase(definition).map { phase =>
      definition.id match
        case "liquid_storager_1" | "gas_storager_1" => definition.buffer.getOrElse(500)
        case _ => if phase == "固态" then 500 else 200
    }
      .orElse(Option.when(definition.id == "loader_1" && device.store.isEmpty)(100000))
    val capacity = device.bufferCapacity.orElse(default).orElse(definition.buffer)
    if Set(FacilityRole.Machine, FacilityRole.Reactor, FacilityRole.ExpandedReactor)(definition.role) then
      capacity.map(_.min(50))
    else capacity

  private def extractorKind(definition: FacilityDef): Option[ResourceKind] =
    if definition.id == "gas_pump_1" then Some(ResourceKind.GasVent)
    else if definition.id.startsWith("miner_") then Some(ResourceKind.OreVein)
    else if Set("pump_1", "pump_2")(definition.id) then Some(ResourceKind.WaterSource)
    else None

  def supports(definition: FacilityDef): Boolean =
    definition.role == FacilityRole.Source || definition.role == FacilityRole.DepotOut ||
      extractorKind(definition).nonEmpty || storagePhase(definition).nonEmpty

  def resolve(device: Device, definition: FacilityDef, nodes: List[ResourceNode],
      materials: Map[String, Material]): Option[SourceSupply] =
    Option.when(supports(definition)) {
      val ports = definition.ports.filter(_.direction == PortType.Output)
      val footprint = Grid.occupied(device, definition).toSet
      val kind = extractorKind(definition)
      val storage = storagePhase(definition)
      def compatible(item: String): Boolean =
        materials.get(item).exists(material =>
          kind.forall(_.phase == material.phase) && storage.forall(_ == material.phase) &&
            ports.exists(port => material.medium.contains(port.medium)))
      val node = nodes.filter { node =>
        storage.isEmpty && footprint(node.at) && ResourceKind.byName(node.kind).exists(resource =>
          kind.forall(_ == resource) && materials.get(node.itemId).exists(_.phase == resource.phase)) &&
          compatible(node.itemId)
      }.minByOption(node => (node.at.y, node.at.x, node.id))
      val assigned = ports.flatMap(port => device.portItems.get(port.id))
      val initial = assigned ++ device.outputStock.keys.toList ++
        (if storage.isDefined then device.inputStock.keys.toList else Nil)
      val fallback = kind.toList.flatMap {
        case ResourceKind.WaterSource => List("item_liquid_water")
        case ResourceKind.GasVent => Nil
        case ResourceKind.OreVein => Nil
      }
      val items = node.map(_.itemId).toList match
        case Nil => (if initial.isEmpty then fallback else initial).filter(compatible).distinct.sorted
        case covered => covered
      if kind.contains(ResourceKind.GasVent) then
        Some(node.fold(SourceSupply(0, Nil))(vent =>
          SourceSupply(device.supplyRatePerMin.getOrElse(vent.ratePerMin), List(vent.itemId))))
      else device.supplyRatePerMin.orElse(node.map(_.ratePerMin)).map(SourceSupply(_, items))
    }.flatten

  def effectiveRole(device: Device, definition: FacilityDef, supply: Option[SourceSupply]): FacilityRole =
    if storagePhase(definition).contains("固态") then FacilityRole.Storage
    else if Set("power_diffuser_1", "power_pole_2", "power_sta_1")(definition.id) then FacilityRole.Passive
    else if definition.id == "loader_1" && device.store.isEmpty then FacilityRole.Sink
    else if (supply.isDefined && extractorKind(definition).nonEmpty) ||
      (definition.id == "unloader_1" && device.store.isEmpty &&
        (device.portItems.nonEmpty || device.outputStock.nonEmpty || supply.isDefined))
    then FacilityRole.Source
    else definition.role
