class_name SplashOverlay
extends Control

signal action_chosen(choice: String)

const INK := Color("#0d1012")
const PAPER := Color("#eef1ef")
const DIM := Color("#abb5ba")
const YELLOW := WorkbenchStyle.ACCENT
const EDGE := Color("#394147")
const ACTIONS := [
	["运行仿真", "推演当前基地的生产与物流", "wuling"],
	["自由搭建", "放置设施，连接传送带与水管", "sandbox"],
	["案例库", "拆解配平模块与社区产线", "tech_lab"]
]

var _actions: Array[Button] = []
var _intro: VBoxContainer
var _status: Label
var _phase: float = 0.0
var _closing: bool = false
var _still: bool = false
var _entrances: Array[Tween] = []

func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_STOP
	_intro = VBoxContainer.new()
	_intro.add_theme_constant_override("separation", 6)
	add_child(_intro)
	_intro.add_child(WorkbenchStyle.kpi_label("AIC    /    INDUSTRIAL DEBUGGER", 42, YELLOW))
	var title: Label = WorkbenchStyle.label("终末地基建调试器", 92, PAPER)
	var bold := FontVariation.new()
	bold.base_font = WorkbenchStyle.SANS_RAW
	bold.variation_opentype = {TextServerManager.get_primary_interface().name_to_tag("weight"): 780}
	title.add_theme_font_override("font", bold)
	_intro.add_child(title)
	_intro.add_child(WorkbenchStyle.label("搭建产线，回放每一拍，定位物流瓶颈。", 36, DIM))
	_status = WorkbenchStyle.label("正在载入基地…", 30, DIM)
	add_child(_status)
	for index: int in range(ACTIONS.size()):
		_add_action(index)
	_actions[0].disabled = true
	resized.connect(_layout)
	_layout()

func _layout() -> void:
	var start: float = (size.x - 1680.0) * 0.5
	var top: float = (size.y - 1080.0) * 0.5
	_intro.position = Vector2(start, top + 275)
	_status.position = Vector2(start, top + 938)
	for i: int in range(_actions.size()):
		_actions[i].position = Vector2(start + i * 568, top + 712)
		_actions[i].size = Vector2(544, 188)
	queue_redraw()

func _add_action(index: int) -> void:
	var entry: Array = ACTIONS[index]
	var btn: Button = WorkbenchStyle.button("", _dismiss.bind(str(entry[2])))
	add_child(btn)
	_actions.append(btn)
	btn.focus_mode = Control.FOCUS_ALL
	btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	var primary: bool = index == 0
	var normal: Color = YELLOW if primary else Color("#191e22")
	for state: String in ["normal", "pressed", "hover", "disabled", "focus"]:
		var box := StyleBoxFlat.new()
		box.bg_color = normal.lightened(0.12) if state == "hover" else normal
		if state == "disabled":
			box.bg_color = Color("#a3a580")
		box.set_border_width_all(3 if state == "focus" else 1)
		box.border_color = PAPER if state == "focus" or state == "hover" else (normal if primary else EDGE)
		box.draw_center = state != "focus"
		btn.add_theme_stylebox_override(state, box)
	var tone: Color = INK if primary else PAPER
	var heading: Label = WorkbenchStyle.label(str(entry[0]), 44, tone)
	heading.position = Vector2(32, 22)
	btn.add_child(heading)
	var detail: Label = WorkbenchStyle.label(str(entry[1]), 30, Color("#383b14") if primary else DIM)
	detail.position = Vector2(32, 110)
	btn.add_child(detail)
	var arrow: Label = WorkbenchStyle.label("→", 46, tone)
	arrow.position = Vector2(444, 18)
	btn.add_child(arrow)
	btn.draw.connect(func() -> void:
		if btn.has_focus() or btn.is_hovered():
			btn.draw_line(Vector2(1, 185), Vector2(543, 185), tone if primary else YELLOW, 5.0)
	)

func set_workspace_status(message: String, available: bool) -> void:
	_status.text = message
	_actions[0].disabled = not available

func start_boot(instant_mode: bool = false) -> void:
	_closing = false
	for tween: Tween in _entrances:
		if tween.is_valid():
			tween.kill()
	_entrances.clear()
	_intro.modulate.a = 1.0
	for action: Button in _actions:
		action.modulate.a = 1.0
	_still = instant_mode or UiMotion.is_instant()
	show()
	_phase = 0.0
	_layout()
	_actions[1 if _actions[0].disabled else 0].grab_focus()
	if _still:
		return
	UiSfx.play("boot")
	_enter(_intro, 0.0)
	for i: int in range(_actions.size()):
		_enter(_actions[i], 0.08 + i * 0.055)

func _enter(item: Control, delay: float) -> void:
	item.modulate.a = 0.0
	var tw: Tween = item.create_tween().set_parallel().set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	_entrances.append(tw)
	tw.tween_property(item, "modulate:a", 1.0, 0.30).set_delay(delay)
	tw.tween_property(item, "position:y", item.position.y, 0.38).from(item.position.y + 36).set_delay(delay)

func _process(delta: float) -> void:
	if visible and not _still:
		_phase += delta
		queue_redraw()

func _dismiss(choice: String) -> void:
	if _closing:
		return
	_closing = true
	if not _still:
		var tw: Tween = create_tween()
		tw.tween_property(self, "modulate:a", 0.0, 0.16)
		await tw.finished
	hide()
	modulate.a = 1.0
	action_chosen.emit(choice)

func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), INK)
	draw_set_transform((size - Vector2(1920, 1080)) * 0.5)
	for i: int in range(121):
		var x: float = 120 + i * 14
		draw_line(Vector2(x, 94), Vector2(x, 94 + (20 if i % 10 == 0 else 7)), YELLOW if i < 5 else EDGE, 2)
	draw_string(WorkbenchStyle.MONO_MED, Vector2(1618, 982), "AIC / 0.2", HORIZONTAL_ALIGNMENT_LEFT, -1, 30, DIM)
	for i: int in range(33):
		for j: int in range(19):
			var p := Vector2(964 + i * 26, 160 + j * 28)
			draw_circle(p, 1.6, EDGE)
	draw_set_transform((size - Vector2(1920, 1080)) * 0.5 + Vector2(1390, 444))
	for i: int in range(5):
		_block(Vector2(0, 24 + i * 4), 210 + i * 14, 2, INK, EDGE)
	var ends: Array[Vector2] = [Vector2(-292, -146), Vector2(292, -146), Vector2(-292, 146), Vector2(292, 146)]
	for i: int in range(ends.size()):
		var end: Vector2 = ends[i]
		draw_line(Vector2.ZERO, end, EDGE, 20, true)
		draw_line(Vector2.ZERO, end, INK, 15, true)
		for j: int in range(6):
			var t: float = fposmod(_phase * 0.26 + j / 6.0, 1.0)
			if i < 2:
				t = 1.0 - t
			draw_line(end * t, end * (t + 0.04), YELLOW, 5, true)
		if i < 2:
			_station(end)
	_block(Vector2.ZERO, 150, 34, Color("#30383b"), DIM)
	_block(Vector2(0, -36), 124, 16, INK, PAPER)
	for i: int in range(4):
		_block(Vector2(0, -54 - i * 20), 94, 14, Color("#424b50"), PAPER)
	var lift: float = 5 * sin(_phase * 1.8)
	_block(Vector2(0, -148 + lift), 94, 22, YELLOW, YELLOW)
	_block(Vector2(0, -170 + lift), 54, 6, INK, INK)
	_block(Vector2(0, -176 + lift), 36, 6, YELLOW, YELLOW)
	_station(ends[2])
	_station(ends[3])

func _station(p: Vector2) -> void:
	_block(p, 84, 20, Color("#343c40"), DIM)
	_block(p + Vector2(0, -26), 60, 48, Color("#252b30"), PAPER)
	_block(p + Vector2(0, -78), 44, 6, Color("#535d62"), DIM)
	for i: int in range(4):
		var v := p + Vector2(-50 + 12 * i, -59 + 6 * i)
		draw_line(v, v + Vector2(0, 20), YELLOW, 4, true)

func _block(p: Vector2, radius: float, height: float, fill: Color, edge: Color) -> void:
	var up := Vector2(0, -height)
	var l := p - Vector2(radius, 0)
	var r := p + Vector2(radius, 0)
	var front := p + Vector2(0, radius * 0.5)
	var back := p - Vector2(0, radius * 0.5)
	_face([l, front, front + up, l + up, l], fill.darkened(0.24), edge)
	_face([front, r, r + up, front + up, front], fill.darkened(0.58), edge)
	_face([l + up, back + up, r + up, front + up, l + up], fill, edge)

func _face(points: PackedVector2Array, fill: Color, edge: Color) -> void:
	draw_colored_polygon(points.slice(0, 4), fill)
	draw_polyline(points, edge, 1.6, true)
