extends RefCounted

const ROOT := "res://industrial/"
const ALIASES := {"water_pump_1":"pump_1","pipe_splitter":"log_pipe_splitter","pipe_converger":"log_pipe_converger","pipe_connector":"log_pipe_connector","pipe_admission":"log_pipe_conditioner","log_admission":"log_conditioner","furnance_1_liquid":"furnance_1","cmpt_mc_1":"component_mc_1","tools_asm_mc_1":"tools_assebling_mc_1","filling_pd_mc_1_liquid":"filling_powder_mc_1","seedcol_1":"seedcollector_1","planter_1_liquid":"planter_1","filling_pd_mc_1":"filling_powder_mc_1","power_sta_1":"power_station_1","shaper_1_gas":"shaper_1","transmuter_1_gastrans":"transmuter_1","transmuter_2_gastrans":"transmuter_2","transmuter_2_solidtrans":"transmuter_2","liquid_purifier_1_gas":"liquid_purifier_1"}

static func library() -> Array[Dictionary]:
	var entries: Array[Dictionary] = []
	var folders: Array = LayoutData.read(ROOT + "blueprints/index.json").folders
	folders.reverse()
	for folder: Dictionary in folders:
		for key: String in folder.blueprints:
			entries.append({"group": folder.name, "path": ROOT + "blueprints/" + key + ".json"})
	for group: String in DirAccess.get_directories_at(ROOT + "fixtures"):
		var base := ROOT + "fixtures/" + group + "/"
		for file: String in DirAccess.get_files_at(base):
			if file.ends_with(".schema7.json"):
				entries.append({"group": "物流规则", "path": base + file})
	return entries

static func issue(data: Dictionary) -> String:
	if data.get("schemaVersion") != 7 or not data.get("entities") is Dictionary or not data.get("entityOrder") is Array or not data.get("slotLinks") is Array:
		return "缺少版本 7 蓝图的实体、放置顺序或槽位连接"
	var seen := {}
	for key: Variant in data.entityOrder:
		if not key is String or seen.has(key) or not (data.entities as Dictionary).get(key) is Dictionary:
			return "放置顺序重复或引用不存在的设备"
		var entity: Dictionary = data.entities[key]
		if entity.get("id") != key or not entity.get("definitionId") is String or not entity.get("config") is Dictionary or not entity.get("position") is Dictionary or not (entity.get("rotation") is float or entity.get("rotation") is int) or (entity.rotation as float) not in [0.0,90.0,180.0,270.0]:
			return "无效设备配置  " + str(key)
		for axis: String in ["x","y"]:
			var v: Variant = (entity.position as Dictionary).get(axis)
			if not (v is int or v is float) or not is_finite(v as float) or absf(v as float) > 100000 or v != (v as int):
				return "无效坐标  " + str(key)
		seen[key] = true
	if seen.is_empty() or seen.size() != (data.entities as Dictionary).size():
		return "实体数量与放置顺序不一致"
	for link: Variant in data.slotLinks:
		for end: String in ["source", "target"]:
			if not link is Dictionary or not (link as Dictionary).get(end) is Dictionary:
				return "槽位连接缺少端点"
			var ref: Variant = (link[end] as Dictionary).get("entityId")
			if ref != "warehouse" and not seen.has(ref):
				return "槽位连接缺少端点"
	return ""

static func project(data: Dictionary, definitions: Dictionary) -> Dictionary:
	var registry := LayoutData.read(ROOT + "registry.json")
	var shapes := {}
	var bounds := Rect2i()
	var unknown := {}
	var lines := 0
	for key: String in data.entityOrder:
		var e: Dictionary = data.entities[key]
		var kind: String = e.definitionId
		var definition: Dictionary = registry.get(kind, {})
		var local: Dictionary = definitions.get(ALIASES.get(kind,kind), {})
		var linear := kind.ends_with("_1x1")
		if linear:
			lines += 1
		elif definition.is_empty():
			unknown[kind] = true
		var r := BoardGeometry.device_rect({"at":e.position, "rotation":int((e.rotation as float) / 90.0)}, definition)
		bounds = r if shapes.is_empty() else bounds.merge(r)
		shapes[key] = {"rect":r, "name":local.get("name", kind), "line":linear, "missing":definition.is_empty() and not linear}
	return {"bounds":bounds, "shapes":shapes, "lines":lines, "unknown":unknown.keys()}

