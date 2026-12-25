class_name ChamferStyleBox
extends StyleBox
## ReEnd-Components + ak-ui 风格直角 / 45° 斜切角工业 HUD 样式盒：
##   - 纯矢量 45° 斜切角多边形（零圆角糊边）
##   - ak-ui 顶缘 0.75px 镜面微光倒角 + 接触阴影
##   - 可选四角准星括号（⌜ ⌝ ⌞ ⌟ + 精密十字刻度）与左侧/底部克制战术强调条

var bg_color: Color = Color("#14191E", 0.88)
var border_color: Color = Color("#2D363F", 0.95)
var border_width: float = 1.2
var specular_top: Color = Color(1.0, 1.0, 1.0, 0.085)
var shadow_color: Color = Color(0.0, 0.0, 0.0, 0.34)
var shadow_offset: Vector2 = Vector2(0.0, 2.0)

var cut_tl: float = 0.0
var cut_tr: float = 12.0
var cut_br: float = 0.0
var cut_bl: float = 12.0

var left_bar_width: float = 0.0
var left_bar_color: Color = Color("#F2EA28")
var bottom_bar_width: float = 0.0
var bottom_bar_color: Color = Color("#F2EA28")

var draw_brackets: bool = false
var bracket_color: Color = Color("#5E6B78", 0.95)
var bracket_len: float = 11.0
var bracket_width: float = 2.0
var draw_crosshair_ticks: bool = false

func _draw(to_canvas_item: RID, rect: Rect2) -> void:
	if rect.size.x < 4.0 or rect.size.y < 4.0:
		return
	var max_cut: float = minf(rect.size.x, rect.size.y) * 0.42
	var tl: float = clampf(cut_tl, 0.0, max_cut)
	var tr: float = clampf(cut_tr, 0.0, max_cut)
	var br: float = clampf(cut_br, 0.0, max_cut)
	var bl: float = clampf(cut_bl, 0.0, max_cut)

	var poly: PackedVector2Array = _build_polygon(rect, tl, tr, br, bl)

	# 1. 轻微底部接触阴影（仅在不透明/半透明填充可见时绘制）
	if bg_color.a > 0.05 and shadow_color.a > 0.01:
		var shadow_poly: PackedVector2Array = PackedVector2Array()
		for p: Vector2 in poly:
			shadow_poly.append(p + shadow_offset)
		RenderingServer.canvas_item_add_polygon(to_canvas_item, shadow_poly, PackedColorArray([shadow_color]))

	# 2. 主切角填充
	if bg_color.a > 0.005:
		RenderingServer.canvas_item_add_polygon(to_canvas_item, poly, PackedColorArray([bg_color]))

	# 3. 左侧战术强调条（沿内边缘裁切，不越过斜切角）
	if left_bar_width > 0.5:
		var bx: float = rect.position.x
		var by0: float = rect.position.y + tl
		var by1: float = rect.end.y - bl
		if by1 > by0 + 2.0:
			var bar_poly: PackedVector2Array = PackedVector2Array([
				Vector2(bx, by0),
				Vector2(bx + left_bar_width, by0),
				Vector2(bx + left_bar_width, by1),
				Vector2(bx, by1),
			])
			RenderingServer.canvas_item_add_polygon(to_canvas_item, bar_poly, PackedColorArray([left_bar_color]))

	# 4. 底部激活指示条
	if bottom_bar_width > 0.5:
		var bx0: float = rect.position.x + bl
		var bx1: float = rect.end.x - br
		var by: float = rect.end.y
		if bx1 > bx0 + 2.0:
			var bpoly: PackedVector2Array = PackedVector2Array([
				Vector2(bx0, by - bottom_bar_width),
				Vector2(bx1, by - bottom_bar_width),
				Vector2(bx1, by),
				Vector2(bx0, by),
			])
			RenderingServer.canvas_item_add_polygon(to_canvas_item, bpoly, PackedColorArray([bottom_bar_color]))

	# 5. ak-ui 顶缘镜面微光倒角线
	if specular_top.a > 0.005 and bg_color.a > 0.08:
		var sx0: float = rect.position.x + tl + 1.5
		var sx1: float = rect.end.x - tr - 1.5
		if sx1 > sx0 + 4.0:
			RenderingServer.canvas_item_add_line(
				to_canvas_item,
				Vector2(sx0, rect.position.y + 1.2),
				Vector2(sx1, rect.position.y + 1.2),
				specular_top,
				1.0,
				true
			)

	# 6. 锐利 1px–2px 切角描边
	if border_width > 0.1 and border_color.a > 0.01:
		var outline: PackedVector2Array = poly.duplicate()
		outline.append(poly[0])
		RenderingServer.canvas_item_add_polyline(to_canvas_item, outline, PackedColorArray([border_color]), border_width, true)

	# 7. 四角准星括号（ReEnd-Components 标志性 HUD 准星装饰）
	if draw_brackets:
		var blen: float = minf(bracket_len, minf(rect.size.x, rect.size.y) * 0.25)
		var x0: float = rect.position.x
		var y0: float = rect.position.y
		var x1: float = rect.end.x
		var y1: float = rect.end.y
		# 左上角
		if tl > 2.0:
			_add_line(to_canvas_item, Vector2(x0, y0 + tl + blen * 0.5), Vector2(x0, y0 + tl), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x0, y0 + tl), Vector2(x0 + tl, y0), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x0 + tl, y0), Vector2(x0 + tl + blen * 0.5, y0), bracket_color, bracket_width)
		else:
			_add_line(to_canvas_item, Vector2(x0, y0 + blen), Vector2(x0, y0), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x0, y0), Vector2(x0 + blen, y0), bracket_color, bracket_width)
		# 右上角
		if tr > 2.0:
			_add_line(to_canvas_item, Vector2(x1 - tr - blen * 0.5, y0), Vector2(x1 - tr, y0), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x1 - tr, y0), Vector2(x1, y0 + tr), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x1, y0 + tr), Vector2(x1, y0 + tr + blen * 0.5), bracket_color, bracket_width)
		else:
			_add_line(to_canvas_item, Vector2(x1 - blen, y0), Vector2(x1, y0), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x1, y0), Vector2(x1, y0 + blen), bracket_color, bracket_width)
		# 右下角
		if br > 2.0:
			_add_line(to_canvas_item, Vector2(x1, y1 - br - blen * 0.5), Vector2(x1, y1 - br), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x1, y1 - br), Vector2(x1 - br, y1), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x1 - br, y1), Vector2(x1 - br - blen * 0.5, y1), bracket_color, bracket_width)
		else:
			_add_line(to_canvas_item, Vector2(x1, y1 - blen), Vector2(x1, y1), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x1, y1), Vector2(x1 - blen, y1), bracket_color, bracket_width)
		# 左下角
		if bl > 2.0:
			_add_line(to_canvas_item, Vector2(x0 + bl + blen * 0.5, y1), Vector2(x0 + bl, y1), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x0 + bl, y1), Vector2(x0, y1 - bl), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x0, y1 - bl), Vector2(x0, y1 - bl - blen * 0.5), bracket_color, bracket_width)
		else:
			_add_line(to_canvas_item, Vector2(x0 + blen, y1), Vector2(x0, y1), bracket_color, bracket_width)
			_add_line(to_canvas_item, Vector2(x0, y1), Vector2(x0, y1 - blen), bracket_color, bracket_width)

		# 精密准星微小十字点（外角定位标）
		if draw_crosshair_ticks:
			var tick_col: Color = Color(bracket_color, 0.72)
			_draw_cross(to_canvas_item, Vector2(x0 + 5.0, y0 + 5.0), 3.0, tick_col)
			_draw_cross(to_canvas_item, Vector2(x1 - 5.0, y1 - 5.0), 3.0, tick_col)

static func _add_line(ci: RID, a: Vector2, b: Vector2, col: Color, w: float) -> void:
	RenderingServer.canvas_item_add_line(ci, a, b, col, w, true)

static func _draw_cross(ci: RID, center: Vector2, half: float, col: Color) -> void:
	RenderingServer.canvas_item_add_line(ci, center + Vector2(-half, 0.0), center + Vector2(half, 0.0), col, 1.2, true)
	RenderingServer.canvas_item_add_line(ci, center + Vector2(0.0, -half), center + Vector2(0.0, half), col, 1.2, true)

static func _build_polygon(rect: Rect2, tl: float, tr: float, br: float, bl: float) -> PackedVector2Array:
	var x0: float = rect.position.x
	var y0: float = rect.position.y
	var x1: float = rect.end.x
	var y1: float = rect.end.y
	var pts: PackedVector2Array = PackedVector2Array()
	pts.append(Vector2(x0 + tl, y0))
	pts.append(Vector2(x1 - tr, y0))
	if tr > 0.01:
		pts.append(Vector2(x1, y0 + tr))
	pts.append(Vector2(x1, y1 - br))
	if br > 0.01:
		pts.append(Vector2(x1 - br, y1))
	pts.append(Vector2(x0 + bl, y1))
	if bl > 0.01:
		pts.append(Vector2(x0, y1 - bl))
	if tl > 0.01:
		pts.append(Vector2(x0, y0 + tl))
	return pts
