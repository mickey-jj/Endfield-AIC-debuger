class_name PlantRenderer
extends RefCounted
## 写实原版《明日方舟：终末地》AIC 俯视 2D 建筑与物流图标渲染器：
##   - 使用官方 3D 俯视写实建筑贴图（sprites）与真实 3D 物品图标（item-icons）
##   - 支持仿真状态实时光环（运行翠绿灯 / 堵塞与断电脉冲警示 + >=30号角标）、落地弹性动效
##   - 保持全画布标注 >= 30 号字，同时支持「写实实体贴图」与「极简蓝图线框」双外观切换

const MONO: Font = preload("res://assets/JetBrainsMono-Regular.ttf")
const SANS: Font = preload("res://assets/NotoSansSC-Variable.ttf")

const NO_FLIP_DEFS: Array[String] = [
	"pump_1", "pump_2", "gas_pump_1", "liquid_storager_1", "liquid_storager_nop_1", "gas_storager_1",
	"log_splitter", "log_converger", "log_connector", "log_conditioner",
	"log_pipe_splitter", "log_pipe_converger", "log_pipe_connector", "log_pipe_conditioner",
	"power_diffuser_1", "power_pole_2", "power_sta_1", "sp_hub_1", "sp_sub_hub_1", "log_hongs_bus", "log_hongs_bus_source",
]

static func draw_power_aura(canvas: CanvasItem, center: Vector2, cell_px: float) -> void:
	var half: float = cell_px * 6.0
	var rect: Rect2 = Rect2(center - Vector2(half, half), Vector2(half * 2.0, half * 2.0))
	var line_col: Color = Color(0.36, 0.82, 0.98, 0.34)
	canvas.draw_rect(rect, Color(0.24, 0.68, 0.90, 0.06), true)
	canvas.draw_rect(rect, line_col, false, 1.4)
	var arm: float = minf(16.0, half * 0.25)
	var corner_col: Color = Color(0.45, 0.88, 1.0, 0.72)
	canvas.draw_line(rect.position, rect.position + Vector2(arm, 0.0), corner_col, 2.4)
	canvas.draw_line(rect.position, rect.position + Vector2(0.0, arm), corner_col, 2.4)
	canvas.draw_line(Vector2(rect.end.x, rect.position.y), Vector2(rect.end.x - arm, rect.position.y), corner_col, 2.4)
	canvas.draw_line(Vector2(rect.end.x, rect.position.y), Vector2(rect.end.x, rect.position.y + arm), corner_col, 2.4)
	canvas.draw_line(Vector2(rect.position.x, rect.end.y), Vector2(rect.position.x + arm, rect.end.y), corner_col, 2.4)
	canvas.draw_line(Vector2(rect.position.x, rect.end.y), Vector2(rect.position.x, rect.end.y - arm), corner_col, 2.4)
	canvas.draw_line(rect.end, rect.end - Vector2(arm, 0.0), corner_col, 2.4)
	canvas.draw_line(rect.end, rect.end - Vector2(0.0, arm), corner_col, 2.4)

static func draw_resource_node(canvas: CanvasItem, center: Vector2, cell_px: float, node: Dictionary, selected: bool) -> void:
	var kind: String = str(node.get("kind", "GasVent"))
	var rate: int = node.get("ratePerMin", 20) as int
	var item_id: String = str(node.get("itemId", node.get("item", "")))
	var r: float = cell_px * 0.46
	var tone: Color = Color("#c297ff") if kind == "GasVent" else (Color("#55d4df") if kind == "WaterSource" else Color("#ebb05b"))
	var title: String = str(node.get("label", "气矿" if kind == "GasVent" else ("水源" if kind == "WaterSource" else "矿脉")))

	if kind == "GasVent":
		var hex: PackedVector2Array = PackedVector2Array()
		for i: int in range(6):
			var a: float = deg_to_rad(60.0 * float(i) - 30.0)
			hex.append(center + Vector2(cos(a), sin(a)) * r)
		canvas.draw_colored_polygon(hex, Color(tone, 0.28))
		for i: int in range(6):
			canvas.draw_line(hex[i], hex[(i + 1) % 6], tone, 2.4 if selected else 1.8, true)
	elif kind == "WaterSource":
		canvas.draw_circle(center, r, Color(tone, 0.26))
		canvas.draw_arc(center, r, 0.0, TAU, 24, tone, 2.4 if selected else 1.8, true)
	else:
		var diamond: PackedVector2Array = PackedVector2Array([
			center + Vector2(0, -r), center + Vector2(r, 0),
			center + Vector2(0, r), center + Vector2(-r, 0)
		])
		canvas.draw_colored_polygon(diamond, Color(tone, 0.28))
		for i: int in range(4):
			canvas.draw_line(diamond[i], diamond[(i + 1) % 4], tone, 2.4 if selected else 1.8, true)

	var icon_tex: Texture2D = GameAssets.item_icon(item_id)
	if icon_tex != null:
		var isz: float = maxf(24.0, r * 1.25)
		canvas.draw_circle(center, isz * 0.56, Color(0.08, 0.11, 0.11, 0.88))
		canvas.draw_texture_rect(icon_tex, Rect2(center - Vector2(isz, isz) * 0.5, Vector2(isz, isz)), false)
		canvas.draw_arc(center, isz * 0.56, 0.0, TAU, 20, tone, 1.8, true)

	if cell_px >= 28.0:
		var tag: String = "%s %d/m" % [title, rate]
		var tw: float = SANS.get_string_size(tag, HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN).x
		var pill: Rect2 = Rect2(center.x - tw * 0.5 - 8.0, center.y + r + 4.0, tw + 16.0, 38.0)
		canvas.draw_rect(pill, Color(0.08, 0.11, 0.11, 0.90), true)
		canvas.draw_rect(pill, Color(tone, 0.72), false, 1.4)
		canvas.draw_string(SANS, pill.position + Vector2(8.0, 30.0), tag, HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN, tone)

static func draw_plant_body(
	canvas: CanvasItem,
	plate_in: Rect2,
	top_in: Rect2,
	def_id: String,
	role: String,
	name_zh: String,
	product_item: String,
	items_map: Dictionary,
	blueprint_mode: bool,
	show_labels: bool,
	show_icons: bool,
	alert: bool,
	picked: bool,
	ghost: bool,
	ghost_allowed: bool,
	draft_overlap: bool,
	enabled: bool,
	custom_rate: int,
	rotation_quarters: int = 0,
	camera_quarters: int = 0,
	hovered: bool = false,
	sim_status: String = "",
	pulse: float = 0.0,
	spawn_t: float = 0.0
) -> void:
	var plate: Rect2 = plate_in
	var top: Rect2 = top_in
	if spawn_t > 0.0 and not ghost:
		var s: float = lerpf(1.0, 0.84, spawn_t)
		var c: Vector2 = plate_in.get_center()
		var sz: Vector2 = plate_in.size * s
		plate = Rect2(c - sz * 0.5, sz)
		top = Rect2(plate.position + Vector2(2, 2), (plate.size - Vector2(4, 6)).max(Vector2.ONE))

	var is_running: bool = sim_status == "Running"
	var border: Color = WorkbenchStyle.ALERT if (alert or draft_overlap) else (
		WorkbenchStyle.ACCENT if picked else (
			Color("#DCE6EB") if hovered else (
				WorkbenchStyle.OK if is_running else Color("#6e7e77")
			)
		)
	)
	if ghost:
		border = WorkbenchStyle.OK if ghost_allowed else WorkbenchStyle.ALERT

	if blueprint_mode:
		var bp_fill: Color = Color(0.09, 0.16, 0.22, 0.45 if ghost else 0.84)
		var bp_line: Color = Color("#4cb8ff") if not alert and not picked and not is_running else border
		canvas.draw_rect(plate, bp_fill, true)
		canvas.draw_rect(plate, bp_line, false, 2.2)
		canvas.draw_rect(plate.grow(-4.0), Color(bp_line, 0.35), false, 1.0)
	else:
		if not ghost:
			canvas.draw_rect(Rect2(plate.position + Vector2(4.0, 6.0), plate.size), Color(0.02, 0.04, 0.04, 0.48), true)
		var tex: Texture2D = GameAssets.building_sprite(def_id)
		if tex != null:
			var base_flip: int = 0 if def_id in NO_FLIP_DEFS else 2
			var total_q: int = posmod(rotation_quarters + camera_quarters + base_flip, 4)
			var angle: float = float(total_q) * PI * 0.5
			var raw_size: Vector2 = plate.size if total_q % 2 == 0 else Vector2(plate.size.y, plate.size.x)
			var tint: Color = Color(1.0, 1.0, 1.0, 1.0)
			if ghost:
				tint = Color(0.70, 1.0, 0.78, 0.65) if ghost_allowed else Color(1.0, 0.45, 0.45, 0.65)
			elif not enabled:
				tint = Color(0.55, 0.58, 0.60, 0.85)
			elif alert or draft_overlap:
				tint = Color(1.0, 0.74, 0.72, 1.0)

			if role in ["Splitter", "Merger", "Bridge", "Gate"]:
				canvas.draw_rect(plate, Color("#242b2d", 0.92 if not ghost else 0.55), true)
				var pad: Vector2 = Vector2(2.0, 2.0)
				canvas.draw_texture_rect(tex, Rect2(plate.position + pad, (plate.size - pad * 2.0).max(Vector2.ONE)), false, tint)
			else:
				canvas.draw_set_transform(plate.get_center(), angle, Vector2.ONE)
				canvas.draw_texture_rect(tex, Rect2(-raw_size * 0.5, raw_size), false, tint)
				canvas.draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)

			if picked or hovered or alert or draft_overlap or ghost or is_running:
				var bw: float = 3.2 if (picked or alert or draft_overlap) else (2.4 if is_running else 2.2)
				var bcol: Color = border
				if alert:
					bcol = Color(border, 0.65 + 0.35 * (0.5 + 0.5 * sin(pulse * 5.0)))
				canvas.draw_rect(plate, bcol, false, bw)
		else:
			var body_col: Color = Color("#2b3335")
			if ghost:
				body_col = Color(0.24, 0.44, 0.34, 0.45) if ghost_allowed else Color(0.52, 0.22, 0.22, 0.48)
			canvas.draw_rect(plate, Color("#1a2022", 0.92 if not ghost else 0.45), true)
			canvas.draw_rect(top, body_col, true)
			canvas.draw_rect(plate, border, false, 2.4 if (picked or alert) else 1.5)

	# 放置落地光波
	if spawn_t > 0.0 and not ghost:
		var expand: float = (1.0 - spawn_t) * 18.0
		canvas.draw_rect(plate.grow(expand), Color(WorkbenchStyle.ACCENT, spawn_t * 0.85), false, 2.4)

	# 草稿冲突斜纹警示
	if draft_overlap and not ghost:
		var step: float = 16.0
		var x: float = plate.position.x - plate.size.y
		while x < plate.end.x:
			var p1: Vector2 = Vector2(maxf(x, plate.position.x), plate.position.y + maxf(0.0, plate.position.x - x))
			var p2: Vector2 = Vector2(minf(x + plate.size.y, plate.end.x), plate.end.y - maxf(0.0, x + plate.size.y - plate.end.x))
			if p1.x < p2.x and p1.y < p2.y:
				canvas.draw_line(p1, p2, Color(WorkbenchStyle.ALERT, 0.65), 2.5, true)
			x += step

	var center: Vector2 = plate.get_center()
	if show_icons and not product_item.is_empty() and plate.size.x >= 56.0 and plate.size.y >= 46.0:
		var badge_r: float = clampf(minf(plate.size.x, plate.size.y) * 0.24, 18.0, 34.0)
		var badge_pos: Vector2 = center - Vector2(0.0, minf(plate.size.y * 0.16, 20.0)) if (show_labels and plate.size.y >= 110.0) else center
		draw_item_badge(canvas, badge_pos, badge_r, product_item, items_map, ghost)

	# 运行态指示灯 & 异常状态角标（严格 >= 30 号字）
	if not ghost and not sim_status.is_empty():
		if is_running and plate.size.x >= 32.0:
			var led: Vector2 = plate.position + Vector2(10.0, 10.0)
			canvas.draw_circle(led, 5.5, Color(0.05, 0.08, 0.06, 0.9))
			canvas.draw_circle(led, 3.8, Color(WorkbenchStyle.OK, 0.7 + 0.3 * (0.5 + 0.5 * sin(pulse * 4.0))))
		elif alert and (plate.size.x >= 72.0 or picked or hovered):
			var st_txt: String = "堵塞" if sim_status == "OutputBlocked" else ("断电" if sim_status == "PausedPower" else "异常")
			var st_col: Color = WorkbenchStyle.ALERT if sim_status == "OutputBlocked" else WorkbenchStyle.BELT
			var sw: float = SANS.get_string_size(st_txt, HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN).x
			var sp: Rect2 = Rect2(plate.position.x + 4.0, plate.position.y + 4.0, sw + 14.0, 36.0)
			canvas.draw_rect(sp, Color(0.14, 0.05, 0.06, 0.92), true)
			canvas.draw_rect(sp, st_col, false, 1.8)
			canvas.draw_string(SANS, sp.position + Vector2(7.0, 28.0), st_txt, HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN, st_col)

	var show_pill: bool = show_labels and not name_zh.is_empty() and (plate.size.x >= 116.0 or picked or hovered)
	if show_pill and plate.size.y >= 36.0:
		var font: Font = WorkbenchStyle.sans_font()
		var fsize: int = WorkbenchStyle.FONT_MIN
		var txt_w: float = font.get_string_size(name_zh, HORIZONTAL_ALIGNMENT_LEFT, -1, fsize).x
		if txt_w + 22.0 <= plate.size.x or picked or hovered:
			var pill_w: float = txt_w + 18.0
			var pill_h: float = 38.0
			var py: float = center.y + minf(plate.size.y * 0.20, 22.0) if (show_icons and not product_item.is_empty() and plate.size.y >= 116.0) else (center.y - pill_h * 0.5)
			var pill: Rect2 = Rect2(center.x - pill_w * 0.5, py, pill_w, pill_h)
			canvas.draw_rect(pill, Color(0.06, 0.08, 0.10, 0.88 if not ghost else 0.52), true)
			canvas.draw_rect(pill, Color(border, 0.85), false, 1.4)
			canvas.draw_string(font, Vector2(pill.position.x + 9.0, pill.end.y - 7.0), name_zh, HORIZONTAL_ALIGNMENT_LEFT, -1, fsize, Color("#F4F7F9"))

	if custom_rate > 0 and plate.size.x >= 72.0:
		var rtxt: String = "%d/m" % custom_rate
		var rw: float = MONO.get_string_size(rtxt, HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN).x
		var rp: Rect2 = Rect2(plate.end.x - rw - 14.0, plate.position.y + 4.0, rw + 10.0, 36.0)
		canvas.draw_rect(rp, Color(0.08, 0.12, 0.10, 0.90), true)
		canvas.draw_rect(rp, WorkbenchStyle.ACCENT, false, 1.3)
		canvas.draw_string(MONO, rp.position + Vector2(5.0, 28.0), rtxt, HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN, WorkbenchStyle.ACCENT)

static func draw_item_badge(canvas: CanvasItem, center: Vector2, radius: float, item_id: String, items_map: Dictionary, ghost: bool = false) -> void:
	var alpha: float = 0.55 if ghost else 1.0
	var tex: Texture2D = GameAssets.item_icon(item_id)
	canvas.draw_circle(center + Vector2(0.0, 2.0), radius + 1.5, Color(0.02, 0.03, 0.04, 0.45 * alpha))
	canvas.draw_circle(center, radius, Color(0.11, 0.14, 0.16, 0.94 * alpha))
	if tex != null:
		var inner: float = radius * 1.58
		canvas.draw_texture_rect(tex, Rect2(center - Vector2(inner, inner) * 0.5, Vector2(inner, inner)), false, Color(1.0, 1.0, 1.0, alpha))
	else:
		var tint: Color = item_color(item_id, items_map)
		canvas.draw_circle(center, radius * 0.62, Color(tint, alpha))
	canvas.draw_arc(center, radius, 0.0, TAU, 24, Color(0.95, 0.97, 0.96, 0.96 * alpha), 2.0, true)

static func draw_moving_item(canvas: CanvasItem, center: Vector2, cell_px: float, item_id: String, items_map: Dictionary, is_pipe: bool) -> void:
	var r: float = clampf(cell_px * 0.36, 12.0, 24.0)
	var tex: Texture2D = GameAssets.item_icon(item_id)
	if is_pipe:
		canvas.draw_circle(center, r, Color(0.08, 0.16, 0.21, 0.92))
		if tex != null:
			var sz: float = r * 1.55
			canvas.draw_texture_rect(tex, Rect2(center - Vector2(sz, sz) * 0.5, Vector2(sz, sz)), false)
		else:
			canvas.draw_circle(center, r * 0.6, item_color(item_id, items_map))
		canvas.draw_arc(center, r, 0.0, TAU, 20, Color("#9fefff"), 2.0, true)
	else:
		canvas.draw_circle(center + Vector2(0.0, 1.5), r + 1.0, Color(0.03, 0.04, 0.05, 0.45))
		canvas.draw_circle(center, r, Color(0.13, 0.15, 0.16, 0.92))
		if tex != null:
			var sz: float = r * 1.62
			canvas.draw_texture_rect(tex, Rect2(center - Vector2(sz, sz) * 0.5, Vector2(sz, sz)), false)
		else:
			canvas.draw_circle(center, r * 0.62, item_color(item_id, items_map))
		canvas.draw_arc(center, r, 0.0, TAU, 20, Color("#f5f5f0"), 1.8, true)

static func item_color(item_id: String, items_map: Dictionary) -> Color:
	var entry: Dictionary = items_map.get(item_id, {}) as Dictionary
	var phase: String = str(entry.get("phase", ""))
	if item_id.contains("xiranite"):
		return Color("#52e5b2") if not item_id.contains("gas") else Color("#c297ff")
	if item_id.contains("sewage") or item_id.contains("waste"):
		return Color("#8c9e59")
	if item_id.contains("water"):
		return Color("#50c9f0")
	if item_id.contains("iron") or item_id.contains("steel"):
		return Color("#9cb9d4")
	if item_id.contains("copper") or item_id.contains("origocrust"):
		return Color("#e09952")
	if item_id.contains("plant") or item_id.contains("seed") or item_id.contains("grass"):
		return Color("#7bd466")
	if phase == "液态":
		return Color("#55d4df")
	if phase == "气态":
		return Color("#c297ff")
	return Color("#ebb05b")
