package services.presets.utils

import services.blueprint.objects.*
import services.registry.objects.{Catalog, Cell}

private[presets] final class PresetLayouts(catalog: Catalog):
  private val geometry = PresetGeometry(catalog)
  import geometry.*

  private val ore = "item_iron_ore"
  private val ingot = "item_iron_nugget"
  private val ironPowder = "item_iron_powder"
  private val sewage = "item_liquid_sewage"
  private val slag = "item_liquid_xiranite_poly"
  private val xiranite = "item_liquid_xiranite"
  private val water = "item_liquid_water"
  private val crystal = "item_xiranite_poly"
  private val furnaceRecipe = "furnance_iron_nugget_1"
  private val grinderRecipe = "grinder_iron_powder_1"

  private def furnace(id: String, x: Int, y: Int, recipe: String = furnaceRecipe): Device =
    device(id, "furnance_1", x, y, recipes = List(recipe), capacity = Some(50))

  private def grinder(id: String, x: Int, y: Int): Device =
    device(id, "grinder_1", x, y, recipes = List(grinderRecipe), capacity = Some(50))

  def refinement(title: String, crush: Boolean = false): FactoryLayout =
    val exit = sink("product", 0, 1)
    val mill = grinder("grinder", 0, 2)
    val offset = if crush then 3 else 0
    val machine = furnace("furnace", 0, 2 + offset)
    val feed = source("ore-feed", ore, 30, 0, 5 + offset)
    val (processing, discharge) = if crush then
      (List(mill), List(wire(machine, "o1", mill, "i1"), wire(mill, "o1", exit, "i0")))
    else (Nil, List(wire(machine, "o1", exit, "i0")))
    layout(title, List(feed, machine, exit) ++ processing, wire(feed, "o0", machine, "i1") :: discharge)

  private def crystalCircuit(prefix: String, offset: Int, smallWaste: Boolean, relief: Boolean): (List[Device], List[Route]) =
    val pool = device(prefix + "pool", "mix_pool_1", offset + 3, 2, recipes = List("pool_xiranite_poly_1"),
      capacity = Some(if smallWaste then 4 else 50), items = Map("o0" -> crystal, "o2" -> sewage))
    val powder = source(prefix + "iron-feed", ironPowder, 30, offset + 3, 7)
    val liquid = source(prefix + "slag-feed", slag, 60, offset, 2, facility = "liquid_storager_1")
    val product = sink(prefix + "crystal-sink", offset + 3, 1)
    val waste = device(prefix + "waste-sink", "liquid_storager_1", offset + (if relief then 11 else 8), 2,
      capacity = Option.when(smallWaste)(2))
    val main = List(wire(powder, "o0", pool, "i0"), wire(liquid, "o0", pool, "i2"), wire(pool, "o0", product, "i0"))
    val machines = List(pool, powder, liquid, product, waste)
    if relief then
      val valve = device(prefix + "relief", "log_pipe_splitter", offset + 9, 3, rotation = 1)
      val reserve = device(prefix + "reserve", "liquid_storager_1", offset + 8, 4, rotation = 1)
      (machines ++ List(valve, reserve),
        main ++ List(wire(pool, "o2", valve, "i0"), wire(valve, "o1", waste, "i0"), wire(valve, "o0", reserve, "i0")))
    else (machines, main :+ wire(pool, "o2", waste, "i0"))

  def wuling(title: String): FactoryLayout =
    val (devices, routes) = crystalCircuit("", 0, smallWaste = false, relief = false)
    layout(title, devices, routes)

  def antiImplosion(title: String): FactoryLayout =
    val (blocked, single) = crystalCircuit("unprotected-", 0, smallWaste = true, relief = false)
    val (protectedDevices, bypass) = crystalCircuit("protected-", 12, smallWaste = true, relief = true)
    layout(title, blocked ++ protectedDevices, single ++ bypass)

  def expanded(title: String): FactoryLayout =
    val pool = device("expanded-pool", "mix_pool_2", 3, 2,
      recipes = List("pool_xiranite_poly_2", "pool_liquid_liquid_xiranite_2"),
      capacity = Some(50), items = Map("o0" -> crystal, "o4" -> sewage, "o5" -> xiranite))
    val iron = source("iron-feed", ironPowder, 30, 3, 7)
    val powder = source("xiranite-feed", "item_xiranite_powder", 30, 6, 7)
    val slagFeed = source("slag-feed", slag, 60, -1, 2, facility = "liquid_storager_1")
    val waterFeed = source("water-feed", water, 30, -1, 5, facility = "pump_1")
    val product = sink("crystal-sink", 3, 1)
    val waste = device("waste-sink", "liquid_storager_1", 10, 2)
    val xiraniteExit = device("xiranite-sink", "liquid_storager_1", 10, 5)
    layout(title, List(pool, iron, powder, slagFeed, waterFeed, product, waste, xiraniteExit), List(
      wire(iron, "o0", pool, "i0"), wire(powder, "o0", pool, "i3"),
      wire(slagFeed, "o0", pool, "i4"), wire(waterFeed, "o0", pool, "i5"),
      wire(pool, "o0", product, "i0"), wire(pool, "o4", waste, "i0"), wire(pool, "o5", xiraniteExit, "i0")))

  def gasManifold(title: String): FactoryLayout =
    val gas = "item_gas_xiranite"
    val left = source("west-pump", gas, 20, -3, 4, facility = "gas_pump_1")
    val right = source("east-pump", gas, 20, 5, 4, rotation = 2, facility = "gas_pump_1")
    val merger = device("gas-merger", "log_pipe_converger", 3, 5)
    val gate = device("gas-gate", "log_pipe_conditioner", 3, 3)
      .copy(gate = Some(GateSettings(Some(gas), None, Some(2000))))
    val exit = device("gas-output", "gas_storager_1", 2, 0, rotation = 3)
    FactoryLayout(1, catalog.version, title, 5, 7, List(left, right, merger, gate, exit),
      List(wire(left, "o0", merger, "i0"), wire(right, "o0", merger, "i2"),
        wire(merger, "o0", gate, "i0"), wire(gate, "o0", exit, "i0")), Map.empty, outerRing = 10,
      resourceNodes = List(
        ResourceNode("west-vent", "GasVent", gas, Cell(-2, 5), 20, "息壤气"),
        ResourceNode("east-vent", "GasVent", gas, Cell(6, 5), 20, "息壤气")))

  def doubleFurnace(title: String): FactoryLayout =
    val feed = source("shared-feed", ore, 30, 5, 11)
    val split = device("primary-split", "log_splitter", 6, 10)
    val halves = List(("left", 3, "o2", "i2"), ("right", 9, "o0", "i0")).map {
      case (name, x, output, input) =>
        val supplement = source(s"$name-supplement", ore, 15, x - 1, 11)
        val merger = device(s"$name-merger", "log_converger", x, 10)
        val machine = furnace(s"$name-furnace", x - 1, 7)
        val exit = sink(s"$name-sink", x - 1, 5)
        (List(supplement, merger, machine, exit),
          List(wire(split, output, merger, input), wire(supplement, "o0", merger, "i1"),
            wire(merger, "o0", machine, "i1"), wire(machine, "o1", exit, "i0")))
    }
    layout(title, feed :: split :: halves.flatMap(_._1), wire(feed, "o0", split, "i0") :: halves.flatMap(_._2))

  def overflow(title: String): FactoryLayout =
    val feed = source("ore-feed", ore, 30, 3, 4)
    val splitter = device("overflow-splitter", "log_splitter", 4, 3)
    val primary = device("primary-storage", "storager_1", 3, -2, capacity = Some(3))
    val backup = sink("reserve-storage", 6, 2, rotation = 1)
    layout(title, List(feed, splitter, primary, backup),
      List(wire(feed, "o0", splitter, "i0"), wire(splitter, "o1", primary, "i1"),
        wire(splitter, "o0", backup, "i0", phaseMs = 1000)))

  def divider(title: String): FactoryLayout =
    val feed = source("pulse-feed", ore, 30, 2, 12)
    val stages = List(11, 7, 3).zipWithIndex.map { case (y, index) =>
      (device(s"divider-${index + 1}", "log_splitter", 3, y),
        sink(s"shunt-${index + 1}", 5, y - 1, rotation = 1))
    }
    val exit = sink("eighth-output", 2, 0)
    val splitters = stages.map(_._1)
    val shunts = stages.map { case (splitter, shunt) => wire(splitter, "o0", shunt, "i0") }
    val chain = splitters.zip(splitters.tail).map { case (from, to) => wire(from, "o1", to, "i0") }
    val loadFeed = source("pulse-load-feed", ore, 10, 8, 5)
    val load = furnace("pulse-load", 8, 2).copy(powerOff = true)
    val loadExit = sink("pulse-load-output", 8, 0)
    layout(title, List(feed, exit, loadFeed, load, loadExit) ++ stages.flatMap((splitter, shunt) => List(splitter, shunt)),
      List(wire(feed, "o0", splitters.head, "i0"), wire(splitters.last, "o1", exit, "i0"),
        wire(loadFeed, "o0", load, "i1"), wire(load, "o1", loadExit, "i0")) ++ shunts ++ chain)

  def multiplex(title: String): FactoryLayout =
    val crystalFeed = source("crystal-feed", crystal, 15, 0, 8, rotation = 1)
    val ironFeed = source("iron-feed", ironPowder, 15, 9, 8, rotation = 3)
    val merge = device("multiplexer", "log_converger", 5, 9)
    val split = device("demultiplexer", "log_splitter", 5, 5)
    def filter(id: String, item: String, x: Int, rotation: Int): Device =
      device(id, "log_conditioner", x, 5, rotation, items = Map("i0" -> item))
        .copy(gate = Some(GateSettings(Some(item), None, None)))
    val crystalGate = filter("crystal-filter", crystal, 2, 3)
    val ironGate = filter("iron-filter", ironPowder, 8, 1)
    val crystalExit = sink("crystal-output", 0, 4, rotation = 3)
    val ironExit = sink("iron-output", 9, 4, rotation = 1)
    val waterFeed = source("water-feed", water, 60, 14, 8, facility = "pump_1")
    val sewageFeed = source("sewage-feed", sewage, 60, 23, 8, rotation = 2, facility = "liquid_storager_1")
    val pipeMerge = device("pipe-multiplexer", "log_pipe_converger", 19, 9)
    val pipeSplit = device("pipe-demultiplexer", "log_pipe_splitter", 19, 5)
    def pipeFilter(id: String, item: String, x: Int, rotation: Int): Device =
      device(id, "log_pipe_conditioner", x, 5, rotation, items = Map("i0" -> item))
        .copy(gate = Some(GateSettings(Some(item), None, None)))
    val waterGate = pipeFilter("water-filter", water, 16, 3)
    val sewageGate = pipeFilter("sewage-filter", sewage, 22, 1)
    val waterExit = device("water-output", "liquid_storager_1", 13, 4, rotation = 2)
    val sewageExit = device("sewage-output", "liquid_storager_1", 23, 4)
    val devices = List(crystalFeed, ironFeed, merge, split, crystalGate, ironGate, crystalExit, ironExit,
      waterFeed, sewageFeed, pipeMerge, pipeSplit, waterGate, sewageGate, waterExit, sewageExit)
    layout(title, devices, List(
      wire(crystalFeed, "o0", merge, "i0"), wire(ironFeed, "o0", merge, "i2"), wire(merge, "o0", split, "i0"),
      wire(split, "o2", crystalGate, "i0"), wire(split, "o0", ironGate, "i0"),
      wire(crystalGate, "o0", crystalExit, "i0"), wire(ironGate, "o0", ironExit, "i0"),
      wire(waterFeed, "o0", pipeMerge, "i0"), wire(sewageFeed, "o0", pipeMerge, "i2"), wire(pipeMerge, "o0", pipeSplit, "i0"),
      wire(pipeSplit, "o2", waterGate, "i0"), wire(pipeSplit, "o0", sewageGate, "i0"),
      wire(waterGate, "o0", waterExit, "i0"), wire(sewageGate, "o0", sewageExit, "i0")))

  def pixelArt(title: String): FactoryLayout =
    val letterA = source("a-uprights-feed", water, 60, 3, 9, rotation = 3, facility = "pump_1")
    val crossbar = source("a-crossbar-feed", sewage, 60, 0, 4, facility = "liquid_storager_1")
    val left = device("a-west-bridge", "log_pipe_connector", 4, 5)
    val right = device("a-east-bridge", "log_pipe_connector", 8, 5)
    val uprightExit = device("a-uprights-output", "liquid_storager_1", 7, 9, rotation = 1)
    val crossbarExit = device("a-crossbar-output", "liquid_storager_1", 10, 4)
    val letterI = source("i-feed", ore, 30, 14, 9)
    val iExit = sink("i-output", 14, 0)
    val letterC = source("c-feed", ironPowder, 30, 23, 1, rotation = 3)
    val cExit = sink("c-output", 23, 7, rotation = 1)
    layout(title, List(letterA, crossbar, left, right, uprightExit, crossbarExit, letterI, iExit, letterC, cExit), List(
      wire(letterA, "o0", left, "i0"), wire(left, "o0", right, "i1", List(Cell(4, 2), Cell(8, 2))),
      wire(right, "o1", uprightExit, "i0"), wire(crossbar, "o0", left, "i2"),
      wire(left, "o2", right, "i2"), wire(right, "o2", crossbarExit, "i0"),
      wire(letterI, "o0", iExit, "i0"), wire(letterC, "o0", cExit, "i0", List(Cell(19, 2), Cell(19, 8)))))

  def accounting(title: String): FactoryLayout =
    val mill = grinder("loop-grinder", 3, 1)
    val machine = furnace("loop-furnace", 3, 6, "furnance_iron_nugget_2").copy(inputStock = Map(ironPowder -> 3))
    layout(title, List(mill, machine), List(wire(machine, "o1", mill, "i1"),
      wire(mill, "o1", machine, "i1", List(Cell(7, 0), Cell(7, 9)))))
