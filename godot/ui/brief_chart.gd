class_name BriefChart
extends Control
## 工业简报产耗曲线图（所有标注字号严格 >= 30）。

const MONO: Font = preload("res://assets/JetBrainsMono-Regular.ttf")

var first: PackedFloat32Array = PackedFloat32Array()
var second: PackedFloat32Array = PackedFloat32Array()
var times: PackedFloat64Array = PackedFloat64Array()
var clock: float = 0.0
var seconds: int = 0

func _ready() -> void:
	custom_minimum_size.y = 260
	resized.connect(queue_redraw)

func _draw() -> void:
	var chart: Rect2 = Rect2(Vector2(154, 20), size - Vector2(176, 66))
	draw_rect(Rect2(Vector2.ZERO, size), WorkbenchStyle.WELL)
	var ceiling: float = 1.0
	for series: PackedFloat32Array in [first, second]:
		for amount: float in series:
			ceiling = maxf(ceiling, amount)
	for index_here: int in range(3):
		var level: float = float(index_here) / 2.0
		var y_pos: float = chart.end.y - level * chart.size.y
		draw_line(Vector2(chart.position.x, y_pos), Vector2(chart.end.x, y_pos), WorkbenchStyle.STROKE, 1.0)
		draw_string(MONO, Vector2(6, y_pos + 10.0), "%.0f" % (level * ceiling), HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN, WorkbenchStyle.MUTED)
	_line(first, chart, ceiling, WorkbenchStyle.ACCENT)
	_line(second, chart, ceiling, WorkbenchStyle.PIPE)
	if seconds > 0:
		var cursor: float = chart.position.x + chart.size.x * float(clock) / float(seconds)
		draw_line(Vector2(cursor, chart.position.y), Vector2(cursor, chart.end.y), WorkbenchStyle.MUTED, 2.0)
	draw_string(MONO, Vector2(chart.position.x, chart.end.y + 34), "0s", HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN, WorkbenchStyle.MUTED)
	draw_string(MONO, Vector2(chart.end.x - 152, chart.end.y + 34), "%dd" % (seconds / 86400) if seconds >= 86400 and seconds % 86400 == 0 else "%ss" % seconds, HORIZONTAL_ALIGNMENT_LEFT, -1, WorkbenchStyle.FONT_MIN, WorkbenchStyle.MUTED)

func _line(values: PackedFloat32Array, chart: Rect2, ceiling: float, ink: Color) -> void:
	if values.size() < 2:
		return
	var path: PackedVector2Array = PackedVector2Array()
	for index_here: int in range(values.size()):
		path.push_back(Vector2(chart.position.x + chart.size.x * times[index_here] / maxf(1.0, float(seconds)),
			chart.end.y - chart.size.y * values[index_here] / ceiling))
	draw_polyline(path, ink, 3.0, true)
