class_name BoardGeometry
extends RefCounted

const HEADINGS: Array[String] = ["North", "East", "South", "West"]
const STEPS: Array[Vector2i] = [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]

static func device_rect(device: Dictionary, definition: Dictionary) -> Rect2i:
	var footprint: Vector2i = LayoutData.point(definition.get("size"))
	var safe: Vector2i = footprint if footprint.x > 0 and footprint.y > 0 else Vector2i.ONE
	var rotation: int = device.get("rotation", 0) as int
	return Rect2i(LayoutData.point(device.get("at")), safe if rotation % 2 == 0 else Vector2i(safe.y, safe.x))

static func ports(device: Dictionary, definition: Dictionary) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	var footprint: Vector2i = LayoutData.point(definition.get("size"))
	var origin: Vector2i = LayoutData.point(device.get("at"))
	var rotation: int = device.get("rotation", 0) as int
	for port: Dictionary in LayoutData.records(definition.get("ports", [])):
		var local: Vector2i = LayoutData.point(port.get("cell"))
		match rotation:
			1:
				local = Vector2i(footprint.y - 1 - local.y, local.x)
			2:
				local = footprint - Vector2i.ONE - local
			3:
				local = Vector2i(local.y, footprint.x - 1 - local.x)
		var side: int = posmod(HEADINGS.find(port.get("side", "North") as String) + rotation, 4)
		result.append({
			"ref": {"device": device.get("id", ""), "port": port.get("id", "")},
			"cell": origin + local, "step": STEPS[side], "level": port.get("level", 0),
			"medium": port.get("medium", ""), "direction": port.get("direction", "")
		})
	return result

static func point_for(port: Dictionary) -> Vector2:
	var cell: Vector2i = port.get("cell", Vector2i.ZERO) as Vector2i
	var step: Vector2i = port.get("step", Vector2i.ZERO) as Vector2i
	return Vector2(cell) + Vector2(0.5, 0.5) + Vector2(step) * 0.49

static func bounds(layout: Dictionary) -> Rect2i:
	return Rect2i(0, 0, layout.get("width", 38) as int, layout.get("height", 22) as int)

static func map_bounds(layout: Dictionary) -> Rect2i:
	return bounds(layout).grow(clampi((layout.get("outerRing", 10) as int), 10, 24))

static func valid_location(layout: Dictionary, device: Dictionary, target: Rect2i) -> bool:
	if device.get("definition") == "gas_pump_1":
		return map_bounds(layout).encloses(target) and not bounds(layout).intersects(target)
	return bounds(layout).encloses(target)

static func placement_allowed(layout: Dictionary, definitions: Dictionary, device: Dictionary) -> bool:
	var definition: Dictionary = definitions.get(device.get("definition"), {}) as Dictionary
	var target: Rect2i = device_rect(device, definition)
	if not valid_location(layout, device, target):
		return false
	for other: Dictionary in LayoutData.records(layout.get("devices", [])):
		if other.get("id") != device.get("id") and target.intersects(device_rect(other, definitions.get(other.get("definition"), {}) as Dictionary)):
			return false
	for route: Dictionary in LayoutData.records(layout.get("routes", [])):
		if route.get("level", 0) as int == 0:
			for cell: Dictionary in LayoutData.records(route.get("cells", [])):
				if target.has_point(LayoutData.point(cell)):
					return false
	return true

static func path(layout: Dictionary, definitions: Dictionary, start: Vector2i, end: Vector2i, vertical: bool, blocked: Array[Vector2i] = [], pipe: bool = false) -> Array[Vector2i]:
	var limits: Rect2i = map_bounds(layout) if pipe else bounds(layout)
	var obstacles: Dictionary = {}
	for cell: Vector2i in blocked:
		obstacles[cell] = true
	for device: Dictionary in LayoutData.records(layout.get("devices", [])):
		var footprint: Rect2i = device_rect(device, definitions.get(device.get("definition"), {}) as Dictionary)
		for row: int in range(footprint.position.y, footprint.end.y):
			for col: int in range(footprint.position.x, footprint.end.x):
				obstacles[Vector2i(col, row)] = true
	for route: Dictionary in LayoutData.records(layout.get("routes", [])):
		if route.get("level", 0) as int == 0:
			for cell: Dictionary in LayoutData.records(route.get("cells", [])):
				obstacles[LayoutData.point(cell)] = true
	if not limits.has_point(start) or not limits.has_point(end) or obstacles.has(start) or obstacles.has(end):
		return []
	var steps: Array[Vector2i] = [Vector2i.RIGHT, Vector2i.LEFT, Vector2i.UP, Vector2i.DOWN]
	if vertical:
		steps.assign([Vector2i.UP, Vector2i.DOWN, Vector2i.RIGHT, Vector2i.LEFT])
	var frontier: Array[Vector2i] = [start]
	var previous: Dictionary = {start: start}
	var cursor: int = 0
	while cursor < frontier.size():
		var point: Vector2i = frontier[cursor]
		if point == end:
			var cells: Array[Vector2i] = [end]
			while point != start:
				point = previous.get(point, start) as Vector2i
				cells.push_front(point)
			return cells
		for step: Vector2i in steps:
			var next: Vector2i = point + step
			if limits.has_point(next) and not obstacles.has(next) and not previous.has(next):
				previous[next] = point
				frontier.append(next)
		cursor += 1
	return []

