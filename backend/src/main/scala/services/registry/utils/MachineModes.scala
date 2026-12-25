package services.registry.utils

import io.circe.Json
import services.registry.objects.{Catalog, FacilityRole, MachineMode, Quantity}

/** Schema 1 uses recipe groups where the dense registry uses separate entities. */
private[registry] object MachineModes:
  private val aliases = Map(
    "component" -> "cmpt_mc_1", "seedcollector" -> "seedcol_1",
    "filling" -> "filling_pd_mc_1", "tools" -> "tools_asm_mc_1"
  )

  private def variant(group: String, facility: String): String =
    val key = group.stripPrefix("group_")
    val base = aliases.getOrElse(key.takeWhile(_ != '_'), facility)
    val mode = key.split("_").lastOption.getOrElse("")
    (base, mode) match
      case ("filling_pd_mc_1", "liquid" | "gasliquid") => base + "_liquid"
      case ("furnance_1" | "planter_1", "liquid") => base + "_liquid"
      case ("shaper_1" | "liquid_purifier_1", "gas") => base + "_gas"
      case ("transmuter_1" | "transmuter_2", _) => base + "_" + mode
      case _ => base

  private def array(value: Json, field: String): List[Json] =
    value.hcursor.downField(field).focus.flatMap(_.asArray).toList.flatten

  private def text(value: Json, field: String): String =
    value.hcursor.get[String](field).getOrElse("")

  private def signature(items: List[Json]): List[(String, Int)] =
    items.map(item => text(item, "itemId") -> item.hcursor.get[Int]("amount").getOrElse(0)).sorted

  private def amounts(items: List[Quantity]): List[(String, Int)] =
    items.map(q => q.item -> q.count).sorted

  def resolve(catalog: Catalog, raw: Json): Map[String, MachineMode] =
    val definitions = array(raw, "definitions").map(d => text(d, "id") -> d).toMap
    val ordered = array(raw, "recipeDefinitions").groupBy(r => text(r, "machineId"))
    val producers = catalog.facilities.filter(d =>
      Set(FacilityRole.Machine, FacilityRole.Reactor, FacilityRole.ExpandedReactor)(d.role)).map(_.id).toSet
    catalog.recipes.filter(r => producers(r.facility)).groupBy(_.group).map { case (group, recipes) =>
      val machine = variant(group, recipes.head.facility)
      val definition = definitions(machine)
      val channels = array(definition, "recipeChannels").filter(c => array(c, "productStorageGroupIds").nonEmpty)
      val storage = array(definition, "storageSlotGroups")
      def groups(field: String): Set[String] = channels.flatMap(c => array(c, field).flatMap(_.asString)).toSet
      def domains(names: Set[String]): List[Int] = storage.filter(g => names(text(g, "id")))
        .flatMap(g => array(g, "slots").map(_.hcursor.get[Int]("itemFilterType").getOrElse(0)))
      val inputs = groups("ingredientStorageGroupIds")
      val outputs = groups("productStorageGroupIds")
      val order = ordered.getOrElse(machine, Nil).flatMap { source =>
        val in = signature(array(source, "inputs"))
        val out = signature(array(source, "outputs"))
        recipes.find(r => r.inputs.exists(items => amounts(items) == in) && amounts(r.outputs) == out).map(_.id)
      }.distinct
      val threshold = definition.hcursor.downField("blockageAutoClearance").get[Int]("blockedChannelThreshold").toOption
      group -> MachineMode(domains(inputs), domains(outputs), inputs.intersect(outputs).nonEmpty,
        channels.size, threshold, order)
    }
