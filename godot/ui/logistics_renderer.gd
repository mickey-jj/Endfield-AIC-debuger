class_name LogisticsRenderer
extends RefCounted
## 官方 3D 建模物流贴图渲染器（使用 baked-static.webp 真实 3D 渲染的传送带直段/弯段、管道直段/弯段与 3D 货箱）：
## 彻底取代纯手绘折线，还原《明日方舟：终末地》真实的金属传送带导轨与透明工业管道质感。

const EMPTY_BOX_PATH: String = "res://assets/game/logistics/empty-box.webp"
static var _box_tex: Texture2D = null

static func _cargo_box_tex() -> Texture2D:
	if _box_tex == null:
		if ResourceLoader.exists(EMPTY_BOX_PATH):
			var res: Resource = load(EMPTY_BOX_PATH)
			if res is Texture2D:
				_box_tex = res as Texture2D
		if _box_tex == null:
			var abs_p: String = ProjectSettings.globalize_path(EMPTY_BOX_PATH)
			if FileAccess.file_exists(abs_p):
				var img: Image = Image.new()
				if img.load(abs_p) == OK:
					_box_tex = ImageTexture.create_from_image(img)
	return _box_tex

static func draw_modeled_route(
	canvas: CanvasItem,
	screen_points: PackedVector2Array,
	world_cells: Array[Vector2i],
	from_world: Vector2i,
	to_world: Vector2i,
	has_to: bool,
	cell_px: float,
	is_belt: bool,
	yaw_quarters: int,
	cargo: Array,
	items_map: Dictionary,
	blocked: bool,
	show_icons: bool,
	dimmed: bool,
	ghost: bool,
	ghost_allowed: bool,
	selected: bool,
	pixel_fn: Callable
) -> void:
	var atlas: Texture2D = GameAssets.logistics_atlas()
	var tint: Color = Color(1.0, 1.0, 1.0, 0.35 if dimmed else 1.0)
	if ghost:
		tint = Color(0.75, 1.0, 0.72, 0.65) if ghost_allowed else Color(1.0, 0.45, 0.45, 0.68)

	# 1. 使用真实 3D 建模图集逐格绘制每一格传送带 / 管道（直段 + 90° 圆弧弯头）
	if atlas != null and not world_cells.is_empty():
		var tile_size: Vector2 = Vector2(cell_px + 1.2, cell_px + 1.2)
		var half: Vector2 = tile_size * 0.5
		for i: int in range(world_cells.size()):
			var cur: Vector2i = world_cells[i]
			var prev_c: Vector2i = world_cells[i - 1] if i > 0 else from_world
			var next_c: Vector2i = world_cells[i + 1] if i + 1 < world_cells.size() else (to_world if has_to else (cur + (cur - prev_c)))
			var dir_in: Vector2i = _unit_step(cur - prev_c)
			var dir_out: Vector2i = _unit_step(next_c - cur)
			if dir_in == Vector2i.ZERO:
				dir_in = dir_out
			if dir_out == Vector2i.ZERO:
				dir_out = dir_in
			var center: Vector2 = pixel_fn.call(Vector2(cur) + Vector2(0.5, 0.5)) as Vector2

			var frame_key: String = ""
			var angle: float = 0.0
			if dir_in == dir_out or dir_in == -dir_out:
				frame_key = "belt/straight" if is_belt else ("pipe/empty/straight/01" if i % 2 == 0 else "pipe/empty/straight/10")
				angle = _straight_angle(dir_out) + float(yaw_quarters) * PI * 0.5
			else:
				# 90° 弯头：叉积 > 0 表示屏幕顺时针右转，< 0 表示左转
				var cross: int = dir_in.x * dir_out.y - dir_in.y * dir_out.x
				var turn_right: bool = cross > 0
				if is_belt:
					frame_key = "belt/left" if turn_right else "belt/right"
				else:
					frame_key = "pipe/empty/left/01" if turn_right else "pipe/empty/right/01"
				angle = _corner_angle(dir_in, turn_right) + float(yaw_quarters) * PI * 0.5

			var region: Rect2 = GameAssets.logistics_rect(frame_key)
			if region.size.x > 0.0:
				# 实心金属轨道底托，让半透明 3D 建模传送带与玻璃管道在深色战术地板上立体饱满分明
				if is_belt and not ghost and not dimmed:
					var track_bg: Rect2 = Rect2(center - tile_size * 0.42, tile_size * 0.84)
					canvas.draw_rect(track_bg, Color("#3B3935", 0.82), true)
				elif not is_belt and not ghost and not dimmed and not cargo.is_empty():
					var fc: Color = PlantRenderer.item_color(str(cargo[0]), items_map)
					canvas.draw_circle(center, cell_px * 0.26, Color(fc, 0.55))
				canvas.draw_set_transform(center, angle, Vector2.ONE)
				canvas.draw_texture_rect_region(atlas, Rect2(-half, tile_size), region, tint)
				canvas.draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)

	# 2. 端口短衔接线段（保证直贴相邻端口或首尾接驳无断缝）
	if screen_points.size() >= 2 and world_cells.is_empty():
		var col: Color = WorkbenchStyle.BELT if is_belt else WorkbenchStyle.PIPE
		if ghost:
			col = WorkbenchStyle.OK if ghost_allowed else WorkbenchStyle.ALERT
		canvas.draw_polyline(screen_points, Color(col, 0.85), maxf(cell_px * 0.44, 6.0), true)

	# 3. 传送带上（3D 货箱 + 官方真实 3D 物品图标）/ 管道内（真实流体/气体图标）
	if not ghost and show_icons and not dimmed and not cargo.is_empty() and screen_points.size() >= 2:
		var seg_count: int = screen_points.size() - 1
		var box_tex: Texture2D = _cargo_box_tex() if is_belt else null
		for rank: int in range(mini(seg_count,cargo.size())):
			var flow_item := str(cargo[rank])
			var s := seg_count-1-rank
			var pos := screen_points[s].lerp(screen_points[s+1],0.5)
			if is_belt and box_tex != null and cell_px >= 22.0:
				var bsz: float = clampf(cell_px * 0.62, 18.0, 44.0)
				canvas.draw_texture_rect(box_tex, Rect2(pos - Vector2(bsz, bsz) * 0.5, Vector2(bsz, bsz)), false)
			PlantRenderer.draw_moving_item(canvas, pos, cell_px, flow_item, items_map, not is_belt)

	if blocked and not ghost and not dimmed:
		canvas.draw_polyline(screen_points,WorkbenchStyle.ALERT,4,true)
		canvas.draw_circle(screen_points[-1],7.0,WorkbenchStyle.ALERT)
	# 4. 选中高亮 & 悬空末端提示
	if selected and not ghost and screen_points.size() >= 2:
		canvas.draw_polyline(screen_points, WorkbenchStyle.ACCENT, 3.2, true)
	if not has_to and screen_points.size() >= 2:
		canvas.draw_circle(screen_points[screen_points.size() - 1], 6.5, WorkbenchStyle.BELT, false, 2.4, true)

static func _unit_step(delta: Vector2i) -> Vector2i:
	if delta == Vector2i.ZERO:
		return Vector2i.ZERO
	if absi(delta.x) >= absi(delta.y):
		return Vector2i(signi(delta.x), 0)
	return Vector2i(0, signi(delta.y))

static func _straight_angle(dir: Vector2i) -> float:
	# baked-static.webp 默认直段箭头朝南 (+Y)
	if dir == Vector2i(0, 1):
		return 0.0
	if dir == Vector2i(-1, 0):
		return PI * 0.5
	if dir == Vector2i(0, -1):
		return PI
	return -PI * 0.5

static func _corner_angle(dir_in: Vector2i, turn_right: bool) -> float:
	# baked-static.webp 中 belt/left 连接北(-Y)与西(-X)，即自北向南(0,1)进来后向右转向西(-1,0)
	# belt/right 连接北(-Y)与东(+X)，即自北向南(0,1)进来后向左转向东(+1,0)
	var base: float = _straight_angle(dir_in)
	return base if turn_right else base
