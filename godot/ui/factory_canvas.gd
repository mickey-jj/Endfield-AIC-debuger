class_name FactoryCanvas
extends Control
## 全屏工业画布：默认左键拖动移动设备或平移视角（绝不默认框选），X 键进入框选模式。
## 渲染对标原游戏与 AmiyaBot：实体占模、中文标识、产物图标徽章、金属圆角传送带/管道、流动产物动画、
## 平滑聚焦定位、运行雷达扫描光幕、放置落地回弹与设备状态光环。

signal clicked(cell: Vector2i, cursor: Vector2)
signal aimed(cell: Vector2i, cursor: Vector2)
signal frame_selected(grid: Rect2i, extend: bool)
signal drag_started(cell: Vector2i)
signal drag_released(cell: Vector2i)
signal wire_dragged(cell: Vector2i, cursor: Vector2)
signal hovered_changed(cell: Vector2i, element_id: String, zoom_pct: int)
signal context_requested(cell: Vector2i, element_id: String, screen_pos: Vector2)
signal canceled

enum WireInk { READY, OPEN, REJECTED }

const MONO: Font = preload("res://assets/JetBrainsMono-Regular.ttf")
const MATTE: Color = Color("#0F1418")
const RING_FLOOR: Color = Color("#182026")
const FLOOR: Color = Color("#212B32")
const EDGE: Color = Color("#F2EA28")
const CLICK_DRAG: float = 7.0
const BASE_CELL_PX: float = 42.0

var layout: Dictionary = {}
var definitions: Dictionary = {}
var items_map: Dictionary = {}
var recipes_map: Dictionary = {}
var selection: Array[String] = []
var statuses: Dictionary = {}
var layer: int = 0
var frame_mode: bool = false
var aiming_tool: bool = false
var pan_enabled: bool = true
var preview_only: bool = false
var route_medium: String = ""
var ghost_devices: Array[Dictionary] = []
var ghost_routes: Array[Dictionary] = []
var ghost_allowed: bool = false
var hidden_sources: Array[String] = []
var wire_points: PackedVector2Array = PackedVector2Array()
var wire_ink: WireInk = WireInk.OPEN
var draft_overlaps: Dictionary = {}
var active_packets: Dictionary = {}

var blueprint_mode: bool = false
var show_labels: bool = true
var show_icons: bool = true
var show_power_aura: bool = true
var line_items: Dictionary = {}
var blocked_lines: Dictionary = {}

var _zoom: float = 1.0
var _pan: Vector2 = Vector2.ZERO
var _yaw: int = 0
var _press: Vector2 = Vector2.ZERO
var _latest: Vector2 = Vector2.ZERO
var _pointer_inside: bool = false
var _held: bool = false
var _boxing: bool = false
var _dragging: bool = false
var _panning: bool = false
var _stretching: bool = false
var _wire_dragging: bool = false

var _hovered_cell: Vector2i = Vector2i(-1, -1)
var _hovered_id: String = ""
var highlight_bus_snap: bool = false

var _pulse_time: float = 0.0
var _scan_progress: float = -1.0
var _focus_target_id: String = ""
var _focus_timer: float = 0.0
var _spawn_anims: Dictionary = {}
var _pan_tween: Tween = null

func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE if preview_only else Control.MOUSE_FILTER_STOP
	clip_contents = true
	resized.connect(queue_redraw)
	mouse_entered.connect(func() -> void: _pointer_inside = true)
	mouse_exited.connect(func() -> void:
		_pointer_inside = false
		_hovered_id = ""
		queue_redraw()
	)

func fit() -> void:
	var devices: Array[Dictionary] = LayoutData.records(layout.get("devices", []))
	var bounds: Rect2i = BoardGeometry.bounds(layout)
	var focus: Rect2i = bounds
	if not devices.is_empty():
		var first_rect: Rect2i = BoardGeometry.device_rect(devices[0], definitions.get(devices[0].get("definition"), {}) as Dictionary)
		focus = first_rect
		for i: int in range(1, devices.size()):
			var r: Rect2i = BoardGeometry.device_rect(devices[i], definitions.get(devices[i].get("definition"), {}) as Dictionary)
			focus = focus.merge(r)
		focus = focus.grow(1 if preview_only else 5)
		if not preview_only:
			focus.position.y = mini(focus.position.y, -4)
	var span: Vector2 = Vector2(maxf(float(focus.size.x), 3.0 if preview_only else 14.0), maxf(float(focus.size.y), 3.0 if preview_only else 10.0))
	var pad_x: float = 32.0 if preview_only else 180.0
	var pad_y: float = 32.0 if preview_only else 330.0
	var view_w: float = maxf(240.0, size.x - pad_x)
	var view_h: float = maxf(180.0, size.y - pad_y)
	var target_px: float = clampf(minf(view_w / span.x, view_h / span.y), 10.0, 54.0)
	_zoom = clampf(target_px / BASE_CELL_PX, 0.22, 2.8)
	hovered_changed.emit(_hovered_cell, _hovered_id, int(roundf(_zoom * 100.0)))
	var focus_center: Vector2 = Vector2(focus.position) + Vector2(focus.size) * 0.5
	var offset: Vector2 = focus_center - _grid_center()
	_pan = -offset.rotated(_angle()) * scale_per_cell()
	queue_redraw()

func fit_whole_base() -> void:
	var bounds: Rect2i = BoardGeometry.bounds(layout)
	var ring: int = -BoardGeometry.map_bounds(layout).position.x
	var total_w: float = float(bounds.size.x + ring * 2)
	var total_h: float = float(bounds.size.y + ring * 2)
	var view_w: float = maxf(640.0, size.x - 160.0)
	var view_h: float = maxf(400.0, size.y - 330.0)
	var target_px: float = clampf(minf(view_w / maxf(total_w, 1.0), view_h / maxf(total_h, 1.0)), 10.0, 56.0)
	_zoom = clampf(target_px / BASE_CELL_PX, 0.22, 2.8)
	hovered_changed.emit(_hovered_cell, _hovered_id, int(roundf(_zoom * 100.0)))
	_pan = Vector2.ZERO
	queue_redraw()

func zoom_by(factor: float) -> void:
	_zoom = clampf(_zoom * factor, 0.22, 3.0)
	hovered_changed.emit(_hovered_cell, _hovered_id, int(roundf(_zoom * 100.0)))
	queue_redraw()

func rotate_camera() -> void:
	_yaw = posmod(_yaw + 1, 4)
	_update_pointer()

func _set_pan_anim(val: Vector2) -> void:
	_pan = val
	queue_redraw()

func center_on(cell: Vector2i, animate: bool = false) -> void:
	var offset: Vector2 = Vector2(cell) + Vector2(0.5, 0.5) - _grid_center()
	var target_pan: Vector2 = -offset.rotated(_angle()) * scale_per_cell()
	if _pan_tween != null and _pan_tween.is_valid():
		_pan_tween.kill()
	if animate and not UiMotion.is_instant() and is_inside_tree():
		_pan_tween = create_tween()
		_pan_tween.tween_method(_set_pan_anim, _pan, target_pan, 0.30).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	else:
		_pan = target_pan
		queue_redraw()

func pulse_target(element_id: String) -> void:
	_focus_target_id = element_id
	_focus_timer = 0.0 if UiMotion.is_instant() else 2.2
	queue_redraw()

func trigger_scan_sweep() -> void:
	if UiMotion.is_instant():
		_scan_progress = -1.0
		return
	_scan_progress = 0.0
	queue_redraw()

func trigger_spawn_anim(device_id: String) -> void:
	if UiMotion.is_instant() or device_id.is_empty():
		return
	_spawn_anims[device_id] = 0.26
	queue_redraw()

func reset_gesture() -> void:
	_held = false
	_boxing = false
	_dragging = false
	_panning = false
	_stretching = false
	_wire_dragging = false
	queue_redraw()

func scale_per_cell() -> float:
	return clampf(BASE_CELL_PX * _zoom, 9.0, 128.0)

func _angle() -> float:
	return float(_yaw) * PI * 0.5

func _grid_center() -> Vector2:
	return Vector2(BoardGeometry.bounds(layout).size) * 0.5

func pixel(world: Vector2) -> Vector2:
	var y_off: float = 0.0 if preview_only else -54.0
	return size * 0.5 + Vector2(0.0, y_off) + _pan + (world - _grid_center()).rotated(_angle()) * scale_per_cell()

func grid_position(cursor: Vector2) -> Vector2i:
	var y_off: float = 0.0 if preview_only else -54.0
	var world: Vector2 = (cursor - size * 0.5 - Vector2(0.0, y_off) - _pan).rotated(-_angle()) / scale_per_cell() + _grid_center()
	return Vector2i(floori(world.x), floori(world.y))

func readable_port(cursor: Vector2, direction: String, medium: String) -> Dictionary:
	var best_distance: float = clampf(scale_per_cell() * 0.48, 10.0, 32.0)
	var closest: Dictionary = {}
	for device: Dictionary in LayoutData.records(layout.get("devices", [])):
		var model: Dictionary = definitions.get(device.get("definition"), {}) as Dictionary
		for port: Dictionary in BoardGeometry.ports(device, model):
			if port.get("direction") == direction and port.get("medium") == medium:
				var face: Vector2 = pixel(BoardGeometry.point_for(port))
				var distance: float = face.distance_to(cursor)
				if distance < best_distance:
					closest = port
					best_distance = distance
	return closest

func element_at(cell: Vector2i) -> String:
	for device: Dictionary in LayoutData.records(layout.get("devices", [])):
		if BoardGeometry.device_rect(device, definitions.get(device.get("definition"), {}) as Dictionary).has_point(cell):
			return device.get("id", "") as String
	for route: Dictionary in LayoutData.records(layout.get("routes", [])):
		for position_here: Dictionary in LayoutData.records(route.get("cells", [])):
			if LayoutData.point(position_here) == cell:
				return route.get("id", "") as String
	return ""

func _get_tooltip(position_here: Vector2) -> String:
	if aiming_tool or preview_only:
		return ""
	var id: String = element_at(grid_position(position_here))
	for device: Dictionary in LayoutData.records(layout.get("devices", [])):
		if device.get("id") == id:
			var definition: Dictionary = definitions.get(device.get("definition"), {}) as Dictionary
			var base_name: String = str(definition.get("name", ""))
			var st: String = str(statuses.get(id, ""))
			if st == "OutputBlocked":
				return "%s · 产物堵塞（右键菜单操作）" % base_name
			if st == "PausedPower":
				return "%s · 断电停机（右键菜单操作）" % base_name
			if st == "Running":
				return "%s · 运行中（右键菜单操作）" % base_name
			return "%s（右键可旋转/移动/复制）" % base_name
	for route: Dictionary in LayoutData.records(layout.get("routes", [])):
		if route.get("id") == id:
			return "管道（120/分）" if route.get("medium") == "Pipe" else "传送带（30/分）"
	return ""

func _process(delta: float) -> void:
	if preview_only:
		return
	var need_redraw: bool = false
	if not statuses.is_empty():
		_pulse_time += delta
		need_redraw = true
	if _scan_progress >= 0.0:
		_scan_progress += delta * 1.85
		if _scan_progress > 1.25:
			_scan_progress = -1.0
		need_redraw = true
	if _focus_timer > 0.0:
		_focus_timer = maxf(0.0, _focus_timer - delta)
		if _focus_timer == 0.0:
			_focus_target_id = ""
		need_redraw = true
	if not _spawn_anims.is_empty():
		var keys: Array = _spawn_anims.keys()
		for k: Variant in keys:
			var rem: float = (_spawn_anims[k] as float) - delta
			if rem <= 0.0:
				_spawn_anims.erase(k)
			else:
				_spawn_anims[k] = rem
		need_redraw = true
	if need_redraw:
		queue_redraw()

	if not _pointer_inside or not pan_enabled:
		return
	var arrow: Vector2 = Vector2(
		float(Input.is_physical_key_pressed(KEY_D)) - float(Input.is_physical_key_pressed(KEY_A)),
		float(Input.is_physical_key_pressed(KEY_S)) - float(Input.is_physical_key_pressed(KEY_W))
	)
	if aiming_tool:
		var clearance: float = 24.0
		arrow += Vector2(
			float(_latest.x > size.x - clearance) - float(_latest.x < clearance),
			float(_latest.y > size.y - clearance) - float(_latest.y < clearance)
		)
	if not arrow.is_zero_approx():
		_pan -= arrow.normalized() * 440.0 * delta
		_update_pointer()

func _gui_input(event: InputEvent) -> void:
	if preview_only:
		return
	if event is InputEventMouseButton:
		_mouse_button(event as InputEventMouseButton)
	elif event is InputEventMouseMotion:
		_mouse_motion(event as InputEventMouseMotion)

func _mouse_button(event: InputEventMouseButton) -> void:
	_latest = event.position
	if event.pressed and event.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN]:
		var pivot: Vector2 = event.position - pixel(Vector2.ZERO)
		var before: float = scale_per_cell()
		var gain: float = 1.15 if event.button_index == MOUSE_BUTTON_WHEEL_UP else 1.0 / 1.15
		_zoom = clampf(_zoom * gain, 0.22, 3.0)
		_pan += event.position - pixel(Vector2.ZERO) - pivot * scale_per_cell() / before
		_update_pointer()
	elif event.button_index == MOUSE_BUTTON_RIGHT and event.pressed:
		var cell: Vector2i = grid_position(event.position)
		var hit_id: String = element_at(cell)
		reset_gesture()
		if not aiming_tool and not frame_mode and ghost_devices.is_empty() and wire_points.is_empty() and not hit_id.is_empty():
			context_requested.emit(cell, hit_id, get_global_mouse_position())
		else:
			canceled.emit()
	elif event.button_index == MOUSE_BUTTON_LEFT:
		if event.pressed:
			_held = true
			_wire_dragging = false
			_press = event.position
			_panning = Input.is_physical_key_pressed(KEY_SPACE)
		elif _held:
			_held = false
			var cell: Vector2i = grid_position(event.position)
			if _dragging:
				_dragging = false
				drag_released.emit(cell)
			elif _boxing:
				_boxing = false
				frame_selected.emit(_frame_rect(), event.shift_pressed)
			elif not _panning:
				clicked.emit(cell, event.position)
			_panning = false
			_stretching = false
			queue_redraw()
	accept_event()

func _mouse_motion(event: InputEventMouseMotion) -> void:
	_latest = event.position
	if _panning or (event.button_mask & MOUSE_BUTTON_MASK_MIDDLE) != 0:
		_pan += event.relative
		_update_pointer()
		accept_event()
		return
	if _held and not route_medium.is_empty() and not _wire_dragging and _press.distance_to(_latest) >= CLICK_DRAG:
		_wire_dragging = true
		wire_dragged.emit(grid_position(_press), _press)
	if _held and not aiming_tool and not _stretching and _press.distance_to(_latest) >= CLICK_DRAG:
		_stretching = true
		var start: Vector2i = grid_position(_press)
		var id: String = element_at(start)
		var can_drag: bool = not id.is_empty() and (not frame_mode or selection.has(id))
		if can_drag:
			_dragging = true
			drag_started.emit(start)
		elif frame_mode:
			_boxing = true
		else:
			_panning = true
	if not _boxing:
		_update_pointer()
	queue_redraw()

func _update_pointer() -> void:
	var cell: Vector2i = grid_position(_latest)
	_hovered_cell = cell
	_hovered_id = element_at(cell)
	hovered_changed.emit(cell, _hovered_id, int(roundf(_zoom * 100.0)))
	aimed.emit(cell, _latest)
	queue_redraw()

func _frame_rect() -> Rect2i:
	var first: Vector2i = grid_position(_press)
	var last: Vector2i = grid_position(_latest)
	return Rect2i(first.min(last), (last - first).abs() + Vector2i.ONE)

func _screen_rect(grid: Rect2i) -> Rect2:
	var a: Vector2 = pixel(Vector2(grid.position))
	var b: Vector2 = pixel(Vector2(grid.end))
	return Rect2(a, b - a).abs()

func _draw() -> void:
	var bounds: Rect2i = BoardGeometry.bounds(layout)
	_draw_floor(bounds)
	var devices: Array[Dictionary] = LayoutData.records(layout.get("devices", []))
	var routes: Array[Dictionary] = LayoutData.records(layout.get("routes", []))
	var index: Dictionary = LayoutData.index(devices)
	var cell_px: float = scale_per_cell()

	if show_power_aura:
		for device: Dictionary in devices:
			var def_id: String = str(device.get("definition", ""))
			if def_id.contains("power_diffuser") or def_id.contains("pylon"):
				var def: Dictionary = definitions.get(def_id, {}) as Dictionary
				var rect: Rect2i = BoardGeometry.device_rect(device, def)
				PlantRenderer.draw_power_aura(self, pixel(Vector2(rect.position) + Vector2(rect.size) * 0.5), cell_px)

	for node: Dictionary in LayoutData.records(layout.get("resourceNodes", [])):
		if preview_only:
			continue
		var pt: Vector2i = LayoutData.point(node.get("at"))
		PlantRenderer.draw_resource_node(self, pixel(Vector2(pt) + Vector2(0.5, 0.5)), cell_px, node, selection.has(str(node.get("id", ""))))

	for route: Dictionary in routes:
		_draw_route(route, index)

	for device: Dictionary in devices:
		_draw_plant(device, false)

	if not ghost_devices.is_empty():
		var candidates: Dictionary = index.duplicate()
		candidates.merge(LayoutData.index(ghost_devices), true)
		for route: Dictionary in ghost_routes:
			_draw_route(route, candidates, true)
		for device: Dictionary in ghost_devices:
			_draw_plant(device, true)

	if wire_points.size() >= 2:
		var screen: PackedVector2Array = PackedVector2Array()
		for point: Vector2 in wire_points:
			screen.append(pixel(point))
		var tint: Color = WorkbenchStyle.ACCENT if wire_ink == WireInk.READY else WorkbenchStyle.BELT if wire_ink == WireInk.OPEN else WorkbenchStyle.ALERT
		draw_polyline(screen, Color("#18201d"), 10.0, true)
		draw_polyline(screen, tint, 4.0, true)
		draw_circle(screen[0], 6.5, tint)
		draw_circle(screen[screen.size() - 1], 6.5, tint, false, 2.0, true)

	if _boxing:
		var shape: Rect2i = _frame_rect()
		var box: Rect2 = _screen_rect(shape)
		draw_rect(box, Color(0.95, 0.92, 0.16, 0.14))
		draw_rect(box, WorkbenchStyle.ACCENT, false, 2.2)
		draw_string(MONO, box.position + Vector2(4, -10), "%d × %d" % [shape.size.x, shape.size.y],
			HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN, WorkbenchStyle.ACCENT)

	# 战术聚焦瞄准框动画
	if _focus_timer > 0.0 and not _focus_target_id.is_empty():
		var dev: Dictionary = index.get(_focus_target_id, {}) as Dictionary
		if not dev.is_empty():
			var def_d: Dictionary = definitions.get(dev.get("definition"), {}) as Dictionary
			var r_scr: Rect2 = _screen_rect(BoardGeometry.device_rect(dev, def_d))
			var pulse_w: float = 0.5 + 0.5 * sin(_focus_timer * 10.0)
			var expand: float = 8.0 + 10.0 * pulse_w
			var box_f: Rect2 = r_scr.grow(expand)
			var arm: float = minf(22.0, box_f.size.x * 0.35)
			var col_f: Color = Color(WorkbenchStyle.ACCENT, minf(1.0, _focus_timer * 0.8))
			draw_line(box_f.position, box_f.position + Vector2(arm, 0), col_f, 3.5)
			draw_line(box_f.position, box_f.position + Vector2(0, arm), col_f, 3.5)
			draw_line(Vector2(box_f.end.x, box_f.position.y), Vector2(box_f.end.x - arm, box_f.position.y), col_f, 3.5)
			draw_line(Vector2(box_f.end.x, box_f.position.y), Vector2(box_f.end.x, box_f.position.y + arm), col_f, 3.5)
			draw_line(Vector2(box_f.position.x, box_f.end.y), Vector2(box_f.position.x + arm, box_f.end.y), col_f, 3.5)
			draw_line(Vector2(box_f.position.x, box_f.end.y), Vector2(box_f.position.x, box_f.end.y - arm), col_f, 3.5)
			draw_line(box_f.end, box_f.end - Vector2(arm, 0), col_f, 3.5)
			draw_line(box_f.end, box_f.end - Vector2(0, arm), col_f, 3.5)

	# 仿真雷达扫描激光束
	if _scan_progress >= 0.0:
		var deck: Rect2 = _screen_rect(bounds)
		var beam_x: float = lerpf(deck.position.x, deck.end.x, clampf(_scan_progress, 0.0, 1.0))
		var fade: float = 1.0 - maxf(0.0, (_scan_progress - 0.85) / 0.4)
		var trail_w: float = minf(140.0, deck.size.x * 0.22)
		var t_x0: float = maxf(deck.position.x, beam_x - trail_w)
		if beam_x > t_x0:
			var trail_rect: Rect2 = Rect2(t_x0, deck.position.y, beam_x - t_x0, deck.size.y)
			draw_rect(trail_rect, Color(WorkbenchStyle.PIPE, 0.14 * fade), true)
		if _scan_progress <= 1.04:
			draw_line(Vector2(beam_x, deck.position.y), Vector2(beam_x, deck.end.y), Color(WorkbenchStyle.ACCENT, 0.88 * fade), 3.6)
			draw_line(Vector2(beam_x - 3.0, deck.position.y), Vector2(beam_x - 3.0, deck.end.y), Color(WorkbenchStyle.PIPE, 0.45 * fade), 6.0)

func _draw_floor(bounds: Rect2i) -> void:
	draw_rect(Rect2(Vector2.ZERO, size), MATTE, true)
	var ring: int = -BoardGeometry.map_bounds(layout).position.x
	if ring > 0:
		var outer_rect: Rect2 = _screen_rect(Rect2i(-ring, -ring, bounds.size.x + ring * 2, bounds.size.y + ring * 2))
		draw_rect(outer_rect, RING_FLOOR, true)
		draw_rect(outer_rect, Color("#447C78"), false, 2.0)
		if not preview_only and scale_per_cell() >= 11.0:
			var area := BoardGeometry.map_bounds(layout)
			for x: int in range(area.position.x, area.end.x + 1):
				draw_line(pixel(Vector2(x, area.position.y)), pixel(Vector2(x, area.end.y)), Color("#294542"), 1)
			for y: int in range(area.position.y, area.end.y + 1):
				draw_line(pixel(Vector2(area.position.x, y)), pixel(Vector2(area.end.x, y)), Color("#294542"), 1)

	var deck: Rect2 = _screen_rect(bounds)
	draw_rect(Rect2(deck.position + Vector2(10.0, 12.0), deck.size), Color(0.02, 0.04, 0.05, 0.55), true)
	draw_rect(deck, FLOOR, true)
	var cell_px: float = scale_per_cell()
	if cell_px >= 9.0:
		for x: int in range(bounds.size.x + 1):
			var major: bool = x % 5 == 0
			if not major and cell_px < 16.0:
				continue
			draw_line(pixel(Vector2(x, 0)), pixel(Vector2(x, bounds.size.y)), Color("#3B4D59") if major else Color("#27323A"), 1.35 if major else 1.0)
		for y: int in range(bounds.size.y + 1):
			var major: bool = y % 5 == 0
			if not major and cell_px < 16.0:
				continue
			draw_line(pixel(Vector2(0, y)), pixel(Vector2(bounds.size.x, y)), Color("#3B4D59") if major else Color("#27323A"), 1.35 if major else 1.0)

	_draw_bus_segments(bounds)

	draw_rect(deck, Color(EDGE, 0.72), false, 2.0)
	var arm: float = 16.0
	draw_line(deck.position, deck.position + Vector2(arm, 0), EDGE, 3.2)
	draw_line(deck.position, deck.position + Vector2(0, arm), EDGE, 3.2)
	draw_line(Vector2(deck.end.x, deck.position.y), Vector2(deck.end.x - arm, deck.position.y), EDGE, 3.2)
	draw_line(Vector2(deck.end.x, deck.position.y), Vector2(deck.end.x, deck.position.y + arm), EDGE, 3.2)
	draw_line(Vector2(deck.position.x, deck.end.y), Vector2(deck.position.x + arm, deck.end.y), EDGE, 3.2)
	draw_line(Vector2(deck.position.x, deck.end.y), Vector2(deck.position.x, deck.end.y - arm), EDGE, 3.2)
	draw_line(deck.end, deck.end - Vector2(arm, 0), EDGE, 3.2)
	draw_line(deck.end, deck.end - Vector2(0, arm), EDGE, 3.2)

	if not preview_only and _pointer_inside and BoardGeometry.map_bounds(layout).has_point(_hovered_cell):
		var hc: Rect2 = _screen_rect(Rect2i(_hovered_cell, Vector2i.ONE))
		draw_rect(hc, Color(1.0, 1.0, 1.0, 0.08), true)
		draw_rect(hc, Color(EDGE, 0.50), false, 1.4)

func _draw_bus_segments(bounds: Rect2i) -> void:
	var segs: Array[Dictionary] = LayoutData.records(layout.get("busSegments", []))
	if segs.is_empty():
		return
	var src_tex: Texture2D = GameAssets.building_sprite("log_hongs_bus_source")
	var bus_tex: Texture2D = GameAssets.building_sprite("log_hongs_bus")
	for seg: Dictionary in segs:
		var kind: String = str(seg.get("kind", "segment"))
		var edge: String = str(seg.get("edge", "north"))
		var off: int = seg.get("offset", 0) as int
		var grid_r: Rect2i
		var rot_q: int = 0
		if kind == "source":
			if edge == "north":
				grid_r = Rect2i(off, -4, 4, 4)
			elif edge == "south":
				grid_r = Rect2i(off, bounds.size.y, 4, 4)
			elif edge == "west":
				grid_r = Rect2i(-4, off, 4, 4)
			else:
				grid_r = Rect2i(bounds.size.x, off, 4, 4)
		else:
			if edge == "north":
				grid_r = Rect2i(off, -4, 8, 4)
				rot_q = 1
			elif edge == "south":
				grid_r = Rect2i(off, bounds.size.y, 8, 4)
				rot_q = 3
			elif edge == "west":
				grid_r = Rect2i(-4, off, 4, 8)
				rot_q = 0
			else:
				grid_r = Rect2i(bounds.size.x, off, 4, 8)
				rot_q = 2
		var rect: Rect2 = _screen_rect(grid_r)
		var tex: Texture2D = src_tex if kind == "source" else bus_tex
		if tex != null:
			var total_q: int = posmod(rot_q + _yaw, 4)
			var raw_sz: Vector2 = rect.size if total_q % 2 == 0 else Vector2(rect.size.y, rect.size.x)
			draw_set_transform(rect.get_center(), float(total_q) * PI * 0.5, Vector2.ONE)
			draw_texture_rect(tex, Rect2(-raw_sz * 0.5, raw_sz), false)
			draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
		else:
			draw_rect(rect, Color("#3A464C"), true)
			draw_rect(rect, Color("#88A2AD"), false, 1.5)

		if highlight_bus_snap and kind == "segment":
			var snap_r: Rect2i
			if edge == "north":
				snap_r = Rect2i(off, 0, 8, 1)
			elif edge == "south":
				snap_r = Rect2i(off, bounds.size.y - 1, 8, 1)
			elif edge == "west":
				snap_r = Rect2i(0, off, 1, 8)
			else:
				snap_r = Rect2i(bounds.size.x - 1, off, 1, 8)
			var sr: Rect2 = _screen_rect(snap_r)
			draw_rect(sr, Color(EDGE, 0.24), true)
			draw_rect(sr, EDGE, false, 2.2)

func _port_for(ref: Dictionary, index: Dictionary) -> Dictionary:
	var device: Dictionary = index.get(ref.get("device"), {}) as Dictionary
	if device.is_empty():
		return {}
	var definition: Dictionary = definitions.get(device.get("definition"), {}) as Dictionary
	for port: Dictionary in BoardGeometry.ports(device, definition):
		if port.get("ref") == ref:
			return port
	return {}

func _draw_route(route: Dictionary, index: Dictionary, ghost: bool = false) -> void:
	var points: PackedVector2Array = PackedVector2Array()
	var world_cells: Array[Vector2i] = []
	var source: Dictionary = _port_for(route.get("from", {}) as Dictionary, index)
	var end_ref: Variant = route.get("to")
	var target: Dictionary = _port_for(end_ref as Dictionary, index) if end_ref is Dictionary else {}
	var from_world: Vector2i = source.get("cell", Vector2i.ZERO) as Vector2i if not source.is_empty() else Vector2i.ZERO
	var to_world: Vector2i = target.get("cell", Vector2i.ZERO) as Vector2i if not target.is_empty() else Vector2i.ZERO
	if not source.is_empty():
		points.push_back(pixel(BoardGeometry.point_for(source)))
	for cell: Dictionary in LayoutData.records(route.get("cells", [])):
		var pt: Vector2i = LayoutData.point(cell)
		world_cells.append(pt)
		points.push_back(pixel(Vector2(pt) + Vector2(0.5, 0.5)))
	if not target.is_empty():
		points.push_back(pixel(BoardGeometry.point_for(target)))
	if points.size() < 2:
		return
	var id: String = route.get("id", "") as String
	var belt: bool = route.get("medium") == "Belt"
	var cargo := line_items.get(id,[]) as Array
	var dimmed: bool = (layer == 1 and not belt) or (layer == 2 and belt) or hidden_sources.has(id)
	var mark: bool = selection.has(id) or (_hovered_id == id and not preview_only)
	LogisticsRenderer.draw_modeled_route(
		self,
		points,
		world_cells,
		from_world,
		to_world,
		not target.is_empty(),
		scale_per_cell(),
		belt,
		_yaw,
		cargo,
		items_map,
		blocked_lines.has(id),
		show_icons,
		dimmed,
		ghost,
		ghost_allowed,
		mark,
		pixel
	)

func _primary_product_for_device(device: Dictionary) -> String:
	if device.get("definition") == "gas_pump_1":
		return str(LayoutData.vent_at(layout,Rect2i(LayoutData.point(device.at),Vector2i(3,3))).get("itemId",""))
	var pitems: Dictionary = device.get("portItems", {}) as Dictionary
	if not pitems.is_empty():
		return str(pitems.values()[0])
	var out_stock: Dictionary = device.get("outputStock", {}) as Dictionary
	if not out_stock.is_empty():
		return str(out_stock.keys()[0])
	var def_d: Dictionary = definitions.get(device.get("definition"), {}) as Dictionary
	var fp: Rect2i = BoardGeometry.device_rect(device, def_d)
	for node: Dictionary in LayoutData.records(layout.get("resourceNodes", [])):
		if fp.has_point(LayoutData.point(node.get("at"))):
			return str(node.get("itemId", node.get("item", "")))
	return ""

func _draw_plant(device: Dictionary, ghost: bool) -> void:
	var def_id: String = str(device.get("definition", ""))
	var definition: Dictionary = definitions.get(def_id, {}) as Dictionary
	var footprint: Rect2i = BoardGeometry.device_rect(device, definition)
	var plate: Rect2 = _screen_rect(footprint).grow(-1.0)
	if plate.size.x < 4.0 or plate.size.y < 4.0:
		return
	var id: String = str(device.get("id", ""))
	var role: String = str(definition.get("role", ""))
	var name_zh: String = str(definition.get("name", def_id))
	if def_id == "gas_pump_1":
		var inert := _primary_product_for_device(device) == "item_gas_inert"
		name_zh = "收集泵" if _primary_product_for_device(device).is_empty() else ("惰气泵" if inert else "息壤气泵")
		var glow := Color("#5de1dc") if inert else Color("#d6a2ff")
		draw_circle(plate.get_center(), plate.size.x * 0.62, Color(glow, 0.16))
		draw_arc(plate.get_center(), plate.size.x * 0.59, 0, TAU, 48, glow, 2.0, true)
	var picked: bool = selection.has(id)
	var sim_status: String = str(statuses.get(id, ""))
	var alert: bool = sim_status in ["OutputBlocked", "PausedPower", "PausedActivation", "AwaitingEvidence"]
	var top: Rect2 = Rect2(plate.position + Vector2(2, 2), (plate.size - Vector2(4, 6)).max(Vector2.ONE))
	var custom_rate: int = (device.get("supplyRatePerMin", 0) as int) if device.get("supplyRatePerMin") != null else 0
	var rot_q: int = device.get("rotation", 0) as int
	var spawn_t: float = clampf((_spawn_anims.get(id, 0.0) as float) / 0.26, 0.0, 1.0) if _spawn_anims.has(id) else 0.0

	PlantRenderer.draw_plant_body(
		self,
		plate,
		top,
		def_id,
		role,
		name_zh,
		_primary_product_for_device(device),
		items_map,
		blueprint_mode,
		show_labels,
		show_icons,
		alert,
		picked,
		ghost,
		ghost_allowed,
		draft_overlaps.has(id),
		device.get("enabled", true) as bool,
		0 if preview_only else custom_rate,
		rot_q,
		_yaw,
		_hovered_id == id and not ghost and not preview_only,
		sim_status,
		_pulse_time,
		spawn_t
	)

	for port: Dictionary in BoardGeometry.ports(device, definition):
		var medium: String = str(port.get("medium", ""))
		var point: Vector2 = pixel(BoardGeometry.point_for(port))
		var tint: Color = WorkbenchStyle.BELT if medium == "Belt" else WorkbenchStyle.PIPE
		var active_port: bool = route_medium.is_empty() or medium == route_medium
		var radius: float = 5.5 if not route_medium.is_empty() and active_port else 3.6
		if not active_port:
			tint = tint.lerp(FLOOR, 0.68)
		draw_circle(point, radius + 1.8, Color("#1a2422"))
		if port.get("direction") == "Output":
			draw_circle(point, radius, tint)
		else:
			draw_circle(point, radius, tint, false, 2.0, true)
