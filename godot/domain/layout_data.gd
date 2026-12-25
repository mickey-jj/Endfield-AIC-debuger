class_name LayoutData
extends RefCounted

const CATALOG_PATH: String = "res://data/catalog.json"

static func read(path: String) -> Dictionary:
	var file: FileAccess = FileAccess.open(path, FileAccess.READ)
	if file == null:
		return {}
	var parsed: Variant = JSON.parse_string(file.get_as_text())
	if parsed is Dictionary:
		return parsed as Dictionary
	return {}

static func point(data: Variant) -> Vector2i:
	var cell: Dictionary = data as Dictionary if data is Dictionary else {}
	return Vector2i(cell.get("x", 0) as int, cell.get("y", 0) as int)

static func json_cell(cell: Vector2i) -> Dictionary:
	return {"x": cell.x, "y": cell.y}

static func records(data: Variant) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	if data is Array:
		for entry: Variant in (data as Array):
			if entry is Dictionary:
				result.append(entry as Dictionary)
	return result

static func index(items: Variant) -> Dictionary:
	var result: Dictionary = {}
	for entry: Dictionary in records(items):
		result[entry.get("id", "") as String] = entry
	return result

static func replace(layout: Dictionary, key: String, element: Dictionary) -> Dictionary:
	var changed: Dictionary = layout.duplicate(true)
	var records_here: Array[Dictionary] = records(changed.get(key, []))
	var id: String = element.get("id", "") as String
	for index_here: int in range(records_here.size()):
		if records_here[index_here].get("id", "") as String == id:
			records_here[index_here] = element
			changed[key] = records_here
			return changed
	records_here.append(element)
	changed[key] = records_here
	return changed

static func stow(layout: Dictionary, selection: Array[String]) -> Dictionary:
	var changed: Dictionary = layout.duplicate(true)
	var devices: Array[Dictionary] = []
	var routes: Array[Dictionary] = []
	for device: Dictionary in records(changed.get("devices", [])):
		if not selection.has(device.get("id", "") as String):
			devices.append(device)
	for route: Dictionary in records(changed.get("routes", [])):
		var source: Dictionary = route.get("from", {}) as Dictionary
		var target: Variant = route.get("to")
		if not selection.has(route.get("id", "") as String) and not selection.has(source.get("device", "") as String) 			and (not target is Dictionary or not selection.has((target as Dictionary).get("device", "") as String)):
			routes.append(route)
	changed["devices"] = devices
	changed["routes"] = routes
	return changed

static func new_device(id: String, definition: String, cell: Vector2i, rotation: int) -> Dictionary:
	return {
		"id": id, "definition": definition, "at": json_cell(cell), "rotation": rotation,
		"enabled": true, "recipeIds": [], "bufferCapacity": null, "inputStock": {}, "outputStock": {},
		"powerOff": false, "activationRequired": definition in ["transmuter_1", "transmuter_2"],
		"gate": null, "autoClear": true, "store": null, "portItems": {}
	}

static func fresh(layout: Dictionary) -> Dictionary:
	return {
		"schema": 1, "ruleVersion": layout.get("ruleVersion", ""),
		"name": "新建调试布局", "width": layout.get("width", 38), "height": layout.get("height", 22),
		"region": layout.get("region"), "outerRing": layout.get("outerRing", 5),
		"busSegments": (layout.get("busSegments", []) as Array).duplicate(true),
		"devices": [], "routes": [], "warehouses": (layout.get("warehouses", {}) as Dictionary).duplicate(true)
	}

static func is_standard_tank(device: Dictionary) -> bool:
	return device.get("definition") in ["liquid_storager_1", "gas_storager_1"]

static func tank_capacity(device: Dictionary, definition: Dictionary) -> int:
	if device.get("bufferCapacity") != null:
		return maxi(1, device["bufferCapacity"] as int)
	return definition["buffer"] as int if definition.get("buffer") != null else 500

static func duration(seconds: int) -> String:
	if seconds >= 86400 and seconds % 86400 == 0:
		return "%d天" % (seconds / 86400)
	return "%d秒" % seconds

static func timestamp(seconds: float) -> String:
	if seconds < 3600.0:
		return "%.1fs" % seconds
	var whole: int = int(seconds)
	var day: String = "%dd " % (whole / 86400) if whole >= 86400 else ""
	return "%s%02d:%02d:%04.1f" % [day, whole / 3600 % 24, whole / 60 % 60, fmod(seconds, 60.0)]

static func vent_at(layout: Dictionary, area: Rect2i) -> Dictionary:
	var chosen: Dictionary = {}
	for node: Dictionary in records(layout.get("resourceNodes",[])):
		var cell := point(node.get("at"))
		if node.get("kind") != "GasVent" or not area.has_point(cell):
			continue
		var previous := point(chosen.get("at"))
		if chosen.is_empty() or cell.y < previous.y or (cell.y == previous.y and cell.x < previous.x):
			chosen = node
	return chosen

static func gas_node(id: String, at: Vector2i, gas: String, rate: int) -> Dictionary:
	return {"id":id,"at":json_cell(at),"kind":"GasVent","itemId":gas,"ratePerMin":rate,
		"label":"惰气矿" if gas == "item_gas_inert" else "息壤气矿"}

# 只迁移有旧版气种标记的泵。迁移后去掉标记，移动或收纳设备不会改变矿点。
static func upgrade_gas(layout: Dictionary) -> Dictionary:
	var devices := records(layout.get("devices",[]))
	var result := layout.duplicate()
	var nodes := records(layout.get("resourceNodes",[]))
	for i: int in range(devices.size()):
		var dev := devices[i]
		if dev.get("definition") != "gas_pump_1":
			continue
		var ports := dev.get("portItems",{}) as Dictionary
		if not ports.has("o0"):
			continue
		var area := Rect2i(point(dev.at),Vector2i(3,3))
		if vent_at(result,area).is_empty():
			var item := "item_gas_inert" if ports.o0 == "item_gas_inert" else "item_gas_xiranite"
			nodes.append(gas_node("vent-"+str(dev.id),area.position+Vector2i.ONE,item,20))
			result["resourceNodes"] = nodes
		devices[i] = dev.duplicate()
		devices[i]["portItems"] = {}
	result["devices"] = devices
	return result
