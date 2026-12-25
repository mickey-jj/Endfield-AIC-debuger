class_name LayoutModules
extends RefCounted

static func capture(layout: Dictionary, catalog: Dictionary, ids: Array[String], carry_open: bool = true) -> Dictionary:
	var devices: Array[Dictionary] = []
	var routes: Array[Dictionary] = []
	var box: Rect2i = Rect2i()
	for device: Dictionary in LayoutData.records(layout.get("devices", [])):
		if ids.has(device.get("id", "") as String):
			var footprint: Rect2i = BoardGeometry.device_rect(device, catalog.get(device.get("definition"), {}) as Dictionary)
			box = footprint if devices.is_empty() else box.merge(footprint)
			devices.append(device)
	# 游戏口径：移动设备不携带线路（carry_open=false 时两端都在选区内才随行，
	# 跨边界线由 detach() 在原位截断）；复制/保存蓝图仍携带连接的开放线路。
	for route: Dictionary in LayoutData.records(layout.get("routes", [])):
		var from: Dictionary = route.get("from", {}) as Dictionary
		var to: Variant = route.get("to")
		var inner: bool = to is Dictionary and ids.has(from.get("device", "") as String) 			and ids.has((to as Dictionary).get("device", "") as String)
		if inner or (carry_open and ids.has(from.get("device", "") as String)):
			routes.append(route)
			for cell: Dictionary in LayoutData.records(route.get("cells", [])):
				box = box.merge(Rect2i(LayoutData.point(cell), Vector2i.ONE))
	if devices.is_empty():
		return {}
	return {"devices": devices, "routes": routes, "rect": box}

static func shift(module: Dictionary, definitions: Dictionary, target: Vector2i, rotation: int) -> Dictionary:
	var box: Rect2i = module.get("rect", Rect2i()) as Rect2i
	var devices: Array[Dictionary] = []
	var routes: Array[Dictionary] = []
	for source: Dictionary in LayoutData.records(module.get("devices", [])):
		var shape: Rect2i = BoardGeometry.device_rect(source, definitions.get(source.get("definition"), {}) as Dictionary)
		var moved: Dictionary = source.duplicate(true)
		var origin: Vector2i = _project(shape.position - box.position, shape.size, box.size, rotation)
		moved["at"] = LayoutData.json_cell(target + origin)
		moved["rotation"] = posmod((source.get("rotation", 0) as int) + rotation, 4)
		devices.append(moved)
	for source: Dictionary in LayoutData.records(module.get("routes", [])):
		var moved: Dictionary = source.duplicate(true)
		var cells: Array[Dictionary] = []
		for cell: Dictionary in LayoutData.records(source.get("cells", [])):
			var origin: Vector2i = _project(LayoutData.point(cell) - box.position, Vector2i.ONE, box.size, rotation)
			cells.append(LayoutData.json_cell(target + origin))
		moved["cells"] = cells
		routes.append(moved)
	return {"devices": devices, "routes": routes}

static func _project(point: Vector2i, shape: Vector2i, box: Vector2i, rotation: int) -> Vector2i:
	match rotation:
		1: return Vector2i(box.y - point.y - shape.y, point.x)
		2: return box - point - shape
		3: return Vector2i(point.y, box.x - point.x - shape.x)
		_: return point

static func detach(layout: Dictionary, ids: Array[String]) -> Dictionary:
	var base: Dictionary = LayoutData.stow(layout, ids)
	var routes: Array[Dictionary] = LayoutData.records(base.get("routes"))
	for existing: Dictionary in LayoutData.records(layout.get("routes")):
		var from: Dictionary = existing.get("from", {}) as Dictionary
		var to: Variant = existing.get("to")
		if to is Dictionary and ids.has((to as Dictionary).get("device", "") as String) and not ids.has(from.get("device", "") as String) and not ids.has(existing.get("id", "") as String):
			if not LayoutData.records(existing.get("cells")).is_empty():
				var end: Dictionary = existing.duplicate(true)
				end["to"] = null
				routes.append(end)
	base["routes"] = routes
	return base

static func place(base: Dictionary, patch: Dictionary, next_id: Callable, duplicate: bool) -> Dictionary:
	var current: Dictionary = base.duplicate(true)
	var devices: Array[Dictionary] = LayoutData.records(current.get("devices"))
	var routes: Array[Dictionary] = LayoutData.records(current.get("routes"))
	var remap: Dictionary = {}
	var selected: Array[String] = []
	for source: Dictionary in LayoutData.records(patch.get("devices")):
		var device: Dictionary = source.duplicate(true)
		var old_id: String = device.get("id", "") as String
		var id: String = next_id.call("dev") as String if duplicate else old_id
		device["id"] = id
		remap[old_id] = id
		devices.append(device)
		selected.append(id)
	for source: Dictionary in LayoutData.records(patch.get("routes")):
		var route: Dictionary = source.duplicate(true)
		if duplicate:
			route["id"] = next_id.call("wire")
			route["from"] = _remap_port(route.get("from", {}) as Dictionary, remap)
			var to: Variant = route.get("to")
			if to is Dictionary:
				route["to"] = _remap_port(to as Dictionary, remap)
		routes.append(route)
		selected.append(route.get("id", "") as String)
	current["devices"] = devices
	current["routes"] = routes
	return {"layout": current, "selected": selected}

static func _remap_port(port: Dictionary, ids: Dictionary) -> Dictionary:
	return {"device": ids.get(port.get("device")), "port": port.get("port")}

static func allowed(base: Dictionary, patch: Dictionary, definitions: Dictionary) -> bool:
	var limits: Rect2i = BoardGeometry.bounds(base)
	var cells: Dictionary = {}
	for device: Dictionary in LayoutData.records(base.get("devices")):
		_claim_rect(cells, BoardGeometry.device_rect(device, definitions.get(device.get("definition"), {}) as Dictionary))
	for route: Dictionary in LayoutData.records(base.get("routes")):
		if route.get("level", 0) as int == 0:
			for cell: Dictionary in LayoutData.records(route.get("cells")):
				cells[LayoutData.point(cell)] = true
	for device: Dictionary in LayoutData.records(patch.get("devices")):
		var footprint: Rect2i = BoardGeometry.device_rect(device, definitions.get(device.get("definition"), {}) as Dictionary)
		if not BoardGeometry.valid_location(base, device, footprint):
			return false
		for y: int in range(footprint.position.y, footprint.end.y):
			for x: int in range(footprint.position.x, footprint.end.x):
				var point: Vector2i = Vector2i(x, y)
				if cells.has(point):
					return false
				cells[point] = true
	for route: Dictionary in LayoutData.records(patch.get("routes")):
		for cell: Dictionary in LayoutData.records(route.get("cells")):
			var point: Vector2i = LayoutData.point(cell)
			var area := BoardGeometry.map_bounds(base) if route.get("medium") == "Pipe" else limits
			if not area.has_point(point) or (route.get("level", 0) as int == 0 and cells.has(point)):
				return false
			if route.get("level", 0) as int == 0:
				cells[point] = true
	return true

static func _claim_rect(cells: Dictionary, box: Rect2i) -> void:
	for y: int in range(box.position.y, box.end.y):
		for x: int in range(box.position.x, box.end.x):
			cells[Vector2i(x, y)] = true

static func as_layout(module: Dictionary, source: Dictionary, title: String, definitions: Dictionary) -> Dictionary:
	var result: Dictionary = LayoutData.fresh(source)
	var footprint: Rect2i = module.get("rect", Rect2i()) as Rect2i
	var shifted: Dictionary = shift(module, definitions, Vector2i(1, 1), 0)
	result["name"] = title
	result["width"] = clampi(footprint.size.x + 2, 5, 128)
	result["height"] = clampi(footprint.size.y + 2, 5, 128)
	result["devices"] = shifted.get("devices")
	result["routes"] = shifted.get("routes")
	var stores: Dictionary = source.get("warehouses", {}) as Dictionary
	var required: Dictionary = {}
	for device: Dictionary in LayoutData.records(result.get("devices")):
		var key: Variant = device.get("store")
		if key is String and stores.has(key):
			required[key] = stores[key]
	result["warehouses"] = required
	return result
