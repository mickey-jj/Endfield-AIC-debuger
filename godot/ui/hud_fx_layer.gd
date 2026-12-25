class_name HudFxLayer
extends Control
## 全局终末地战术 HUD 动效与点击涟漪层（MOUSE_FILTER_IGNORE，永不阻塞鼠标）：
##   - 任意左键点击生成：45° 旋转切角菱形扩散波 + 四角锁定准星 + 战术黄中心星芒（260ms）
##   - 常驻系统动效：四角精密工业准星标尺 + 顶/底部微弱扫描光游标脉冲 + 轻扫屏雷达线
##   - 在 --verify* / 动效关闭时自动静音并停止绘制

var _ripples: Array[Dictionary] = []
var _phase: float = 0.0
var _sweep_y: float = 0.0
var _enabled: bool = true

func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	z_index = 200
	var args: PackedStringArray = OS.get_cmdline_user_args()
	if "--verify" in args or "--verify-live" in args or "--verify-controls" in args:
		_enabled = false
		set_process(false)
		set_process_input(false)

func trigger_click(screen_pos: Vector2, accent: Color = WorkbenchStyle.ACCENT) -> void:
	if not _enabled or not UiMotion.animations_enabled:
		return
	_ripples.append({
		"pos": screen_pos,
		"age": 0.0,
		"duration": 0.28,
		"color": accent,
	})
	if _ripples.size() > 14:
		_ripples.pop_front()
	queue_redraw()

func _input(event: InputEvent) -> void:
	if not _enabled or not UiMotion.animations_enabled:
		return
	if event is InputEventMouseButton:
		var mb: InputEventMouseButton = event as InputEventMouseButton
		if mb.pressed and mb.button_index == MOUSE_BUTTON_LEFT:
			trigger_click(mb.position, WorkbenchStyle.ACCENT)
		elif mb.pressed and mb.button_index == MOUSE_BUTTON_RIGHT:
			trigger_click(mb.position, WorkbenchStyle.PIPE)

func _process(delta: float) -> void:
	if not _enabled or not UiMotion.animations_enabled:
		if not _ripples.is_empty():
			_ripples.clear()
			queue_redraw()
		return
	_phase = fmod(_phase + delta, 1000.0)
	_sweep_y = fmod(_sweep_y + delta * 0.085, 1.0)
	var i: int = _ripples.size() - 1
	while i >= 0:
		var item: Dictionary = _ripples[i]
		var next_age: float = (item.get("age", 0.0) as float) + delta
		var dur: float = item.get("duration", 0.28) as float
		if next_age >= dur:
			_ripples.remove_at(i)
		else:
			item["age"] = next_age
			_ripples[i] = item
		i -= 1
	queue_redraw()

func _draw() -> void:
	if not _enabled or not UiMotion.animations_enabled:
		return
	var w: float = size.x
	var h: float = size.y
	if w < 100.0 or h < 100.0:
		return

	# 1. 系统常驻微弱动态扫描光带（增强工业终端生命力）
	var sy: float = _sweep_y * h
	draw_line(Vector2(0.0, sy), Vector2(w, sy), Color(WorkbenchStyle.ACCENT, 0.045), 1.5, true)
	draw_line(Vector2(0.0, sy - 6.0), Vector2(w, sy - 6.0), Color(WorkbenchStyle.PIPE, 0.022), 1.0, true)

	# 2. 顶部/底部沿边游走的精密信号光点
	var pulse_x: float = fmod(_phase * 0.22, 1.0) * (w - 64.0) + 32.0
	draw_line(Vector2(pulse_x - 36.0, 2.0), Vector2(pulse_x + 36.0, 2.0), Color(WorkbenchStyle.ACCENT, 0.36), 2.0, true)
	var pulse_x2: float = (1.0 - fmod(_phase * 0.16 + 0.35, 1.0)) * (w - 64.0) + 32.0
	draw_line(Vector2(pulse_x2 - 28.0, h - 2.0), Vector2(pulse_x2 + 28.0, h - 2.0), Color(WorkbenchStyle.PIPE, 0.28), 2.0, true)

	# 3. 屏幕四角极克制的精密工业定位标（呼吸微亮）
	var breathe: float = 0.28 + 0.14 * sin(_phase * 2.4)
	var corner_col: Color = Color(WorkbenchStyle.BRACKET, breathe)
	var m: float = 6.0
	var clen: float = 16.0
	draw_line(Vector2(m, m), Vector2(m + clen, m), corner_col, 1.5, true)
	draw_line(Vector2(m, m), Vector2(m, m + clen), corner_col, 1.5, true)
	draw_line(Vector2(w - m, m), Vector2(w - m - clen, m), corner_col, 1.5, true)
	draw_line(Vector2(w - m, m), Vector2(w - m, m + clen), corner_col, 1.5, true)
	draw_line(Vector2(m, h - m), Vector2(m + clen, h - m), corner_col, 1.5, true)
	draw_line(Vector2(m, h - m), Vector2(m, h - m - clen), corner_col, 1.5, true)
	draw_line(Vector2(w - m, h - m), Vector2(w - m - clen, h - m), corner_col, 1.5, true)
	draw_line(Vector2(w - m, h - m), Vector2(w - m, h - m - clen), corner_col, 1.5, true)

	# 4. 终末地风格点击准星涟漪动效（外扩菱形 + 内缩四角锁框 + 中心星芒）
	for item: Dictionary in _ripples:
		var pos: Vector2 = item.get("pos", Vector2.ZERO) as Vector2
		var age: float = item.get("age", 0.0) as float
		var dur: float = maxf(0.05, item.get("duration", 0.28) as float)
		var t: float = clampf(age / dur, 0.0, 1.0)
		var ease_t: float = 1.0 - pow(1.0 - t, 3.0)
		var alpha: float = (1.0 - t) * (1.0 - t * 0.35)
		var col: Color = item.get("color", WorkbenchStyle.ACCENT) as Color

		# 外扩 45° 切角菱形波纹
		var r_out: float = lerpf(8.0, 42.0, ease_t)
		var diamond: PackedVector2Array = PackedVector2Array([
			pos + Vector2(0.0, -r_out),
			pos + Vector2(r_out, 0.0),
			pos + Vector2(0.0, r_out),
			pos + Vector2(-r_out, 0.0),
			pos + Vector2(0.0, -r_out),
		])
		draw_polyline(diamond, Color(col, alpha * 0.92), lerpf(2.6, 1.0, ease_t), true)

		# 第二道细白高速外环
		var r_ring: float = lerpf(4.0, 28.0, ease_t)
		draw_arc(pos, r_ring, 0.0, TAU, 24, Color(1.0, 1.0, 1.0, alpha * 0.55), 1.2, true)

		# 四角微缩准星括号
		var b_rad: float = lerpf(22.0, 11.0, ease_t)
		var b_len: float = 5.5
		var b_col: Color = Color(col, alpha * 0.85)
		for sx: float in [-1.0, 1.0]:
			for sy_dir: float in [-1.0, 1.0]:
				var corner: Vector2 = pos + Vector2(sx * b_rad, sy_dir * b_rad)
				draw_line(corner, corner - Vector2(sx * b_len, 0.0), b_col, 1.6, true)
				draw_line(corner, corner - Vector2(0.0, sy_dir * b_len), b_col, 1.6, true)

		# 瞬时中心十字星芒
		if t < 0.45:
			var star_a: float = (1.0 - t / 0.45) * 0.95
			var s_len: float = lerpf(10.0, 3.0, t / 0.45)
			draw_line(pos - Vector2(s_len, 0.0), pos + Vector2(s_len, 0.0), Color(1.0, 1.0, 1.0, star_a), 2.0, true)
			draw_line(pos - Vector2(0.0, s_len), pos + Vector2(0.0, s_len), Color(1.0, 1.0, 1.0, star_a), 2.0, true)
