extends RefCounted
## 设备详情与画布检查栏共享同一套设备分类、计量和配方信息。
const SOLID := ["storager_1", "storager_nop_1", "sp_hub_1", "sp_sub_hub_1"]
const LIQUID := ["liquid_storager_1", "liquid_storager_nop_1"]

static func phase(id: String) -> String:
	if id in SOLID:
		return "固态"
	if id in LIQUID:
		return "液态"
	return "气态" if id == "gas_storager_1" else ""

static func extractor(id: String) -> String:
	if id.begins_with("miner_"):
		return "矿脉"
	if id in ["pump_1", "pump_2"]:
		return "水源"
	return "气矿" if id == "gas_pump_1" else ""

static func supply(definition: Dictionary) -> bool:
	# 游戏口径：只有采集设备（矿机/水泵/气泵）与 Source 供料源有产速，
	# 仓储罐与仓库存取口没有产速字段。
	var id := str(definition.get("id", ""))
	return definition.get("role") in ["Source"] or not extractor(id).is_empty()

static func capacity(device: Dictionary, definition: Dictionary) -> int:
	if device.get("bufferCapacity") != null:
		return device.bufferCapacity as int
	var id := str(device.get("definition", ""))
	if LayoutData.is_standard_tank(device):
		return LayoutData.tank_capacity(device, definition)
	# 游戏口径：协议储存箱 = 6 容纳格 × 50；仓库存取口缓冲 = 1 件。
	if id == "storager_1":
		return 300
	if id in ["loader_1", "unloader_1"]:
		return 1
	if id in SOLID:
		return 500
	if id in LIQUID:
		return 200
	return 0 if definition.get("buffer") == null else definition.buffer as int

static func family(definition: Dictionary) -> String:
	var id := str(definition.get("id", ""))
	if id in ["sp_hub_1", "sp_sub_hub_1"]:
		return "基地核心"
	if not phase(id).is_empty():
		return phase(id) + "仓储"
	if not extractor(id).is_empty():
		return extractor(id) + "采集"
	var roles := {"ExpandedReactor":"双配方反应", "Reactor":"单配方反应", "Source":"供料", "Sink":"接收",
		"DepotIn":"入库", "DepotOut":"出库", "Gate":"物料准入", "Splitter":"分流", "Merger":"汇流", "Bridge":"跨线连接"}
	return str(roles.get(definition.get("role",""), str(definition.get("notes","设施")).split(" · ")[0]))

static func ports(definition: Dictionary, direction: String) -> String:
	var belt := 0
	var pipe := 0
	for p: Dictionary in LayoutData.records(definition.get("ports", [])):
		if p.get("direction") == direction:
			if p.get("medium") == "Pipe":
				pipe += 1
			else:
				belt += 1
	var parts: Array[String] = []
	if belt > 0:
		parts.append("带 ×%d" % belt)
	if pipe > 0:
		parts.append("管 ×%d" % pipe)
	return "  ".join(parts) if not parts.is_empty() else "无"

static func duration(recipe: Dictionary) -> String:
	return String.num((recipe.get("durationMs", 0) as float) / 1000.0, 3) + " 秒"

static func item_name(items: Dictionary, key: String) -> String:
	return str((items.get(key,{}) as Dictionary).get("name",key))

static func total(stock: Dictionary) -> int:
	var sum := 0
	for qty: Variant in stock.values():
		sum += (qty as int)
	return sum

static func fact(key: String, value: String, tone: Color = WorkbenchStyle.TEXT) -> HBoxContainer:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 12)
	row.add_child(WorkbenchStyle.label(key, 30, WorkbenchStyle.MUTED))
	var label := WorkbenchStyle.note(value, tone)
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	row.add_child(label)
	return row

static func observed(snapshot: Dictionary, recipes: Array[Dictionary]) -> Array[Dictionary]:
	var index := LayoutData.index(recipes)
	var result: Array[Dictionary] = []
	var active := (snapshot.get("progressMs",{}) as Dictionary).duplicate()
	active.merge(snapshot.get("channels",{}) as Dictionary)
	for key: Variant in active:
		if index.has(key):
			result.append(index[key] as Dictionary)
	return result

static func mode_picker(device: Dictionary, recipes: Array[Dictionary], changed: Callable) -> OptionButton:
	var picker := OptionButton.new()
	picker.get_popup().add_theme_font_size_override("font_size",30)
	picker.add_item("自动匹配")
	var groups: Array[String] = [""]
	var labels := {"normal":"基础模式","liquid":"液体模式","gasliquid":"气液模式","gas":"气体模式","gastrans":"气体产出","liquidtrans":"液体产出","solidtrans":"固体产出"}
	for r: Dictionary in recipes:
		var group := str(r.get("group",""))
		if groups.has(group):
			continue
		groups.append(group)
		picker.add_item(str(labels.get(group.split("_")[-1],group)))
		if device.get("recipeGroup") == group:
			picker.select(groups.size()-1)
	picker.item_selected.connect(func(i: int) -> void: changed.call(null if i==0 else groups[i]))
	picker.disabled = groups.size() < 3
	return picker

static func compatible(recipes: Array[Dictionary], group: Variant) -> Array[Dictionary]:
	if group == null:
		return recipes
	var result: Array[Dictionary] = []
	for r: Dictionary in recipes:
		if r.get("group") == group:
			result.append(r)
	return result if not result.is_empty() else recipes

static func power(definition: Dictionary) -> String:
	var kw: Variant = definition.get("powerKw",definition.get("power"))
	return "未标注" if kw == null else "%d kW" % (kw as int)


static func purpose(definition: Dictionary) -> String:
	var id := str(definition.get("id",""))
	var descriptions := {
		"power_pole_2":"中继器连接供电网络。切换到搭建视图，检查它与供电桩的位置。",
		"power_diffuser_1":"供电桩向周围设备供电。可在设置中开启供电范围，检查设备是否落在覆盖区。",
		"log_hongs_bus_source":"作为武陵厂内存取线的起点，与基段相接。仓库存取口需要贴在基段上。",
		"log_hongs_bus":"向外延伸存取线。让存货口或取货口与基段共用至少一格边缘。",
	}
	var roles := {
		"Splitter":"将一路来料分给多条支路。在右栏的端口页检查输出方向。",
		"Merger":"多路来料共用一个出口。下游拥堵时，可在画布右栏调整输入优先级。",
		"Bridge":"让两条线路在同一位置交叉。请分别检查各方向的入口和出口。",
		"Gate":"按物料和配额控制通行。未指定的条件保持自动。",
		"DepotIn":"接收传送带送来的物料，存入绑定仓库。",
		"DepotOut":"从绑定仓库取货后送入传送带。"
	}
	return str(descriptions.get(id,roles.get(definition.get("role",""),family(definition))))

static func connections(layout: Dictionary, id: String) -> Array[int]:
	var counts: Array[int] = [0,0]
	for line: Dictionary in LayoutData.records(layout.get("routes",[])):
		if line.get("to") is Dictionary and (line.to as Dictionary).get("device")==id:
			counts[0] += 1
		if line.get("from") is Dictionary and (line["from"] as Dictionary).get("device")==id:
			counts[1] += 1
	return counts
