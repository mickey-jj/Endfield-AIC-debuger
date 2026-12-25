class_name SelectionAnalysisPage
extends PanelContainer
## 框选自动分析报告页面（KPI 卡片 + 净产耗明细，严格 >= 30 号字）：展示框选子产线的紧凑度、功耗、跨边界端口与净产耗。

signal dismissed
signal isolate_debug_requested

var _summary: Label
var _kpi_row: HBoxContainer
var _metrics: VBoxContainer
var _rows: Array[String] = []
var _page: int = 0
const ROWS_PER_PAGE: int = 3

func _ready() -> void:
	custom_minimum_size = Vector2(1420, 810)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.PIPE, 24))
	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 14)
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	top.add_child(WorkbenchStyle.heading("框选自动分析报告", WorkbenchStyle.FONT_HERO))
	top.add_child(WorkbenchStyle.spacer())
	top.add_child(WorkbenchStyle.primary_button("⚡ 框选隔离调试", func() -> void:
		dismissed.emit()
		isolate_debug_requested.emit()
	))
	top.add_child(WorkbenchStyle.ghost_button("关闭", dismissed.emit))

	_summary = WorkbenchStyle.note("", WorkbenchStyle.ACCENT)
	root.add_child(_summary)

	_kpi_row = HBoxContainer.new()
	_kpi_row.add_theme_constant_override("separation", 14)
	root.add_child(_kpi_row)

	root.add_child(HSeparator.new())

	_metrics = VBoxContainer.new()
	_metrics.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_metrics.add_theme_constant_override("separation", 12)
	root.add_child(_metrics)

func _kpi(title: String, val: String, sub: String, col: Color) -> PanelContainer:
	var c: PanelContainer = PanelContainer.new()
	c.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	c.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(col, WorkbenchStyle.WELL, 14))
	var v: VBoxContainer = VBoxContainer.new()
	v.add_theme_constant_override("separation", 4)
	c.add_child(v)
	v.add_child(WorkbenchStyle.label(title, WorkbenchStyle.FONT_MIN, WorkbenchStyle.MUTED))
	v.add_child(WorkbenchStyle.kpi_label(val, WorkbenchStyle.FONT_KPI, col))
	v.add_child(WorkbenchStyle.label(sub, WorkbenchStyle.FONT_MIN, WorkbenchStyle.TEXT))
	return c

func display(data: Dictionary, items: Dictionary) -> void:
	WorkbenchStyle.clear(_kpi_row)
	WorkbenchStyle.clear(_metrics)
	_summary.text = str(data.get("summary", "框选分析完成"))
	var bw: int = data.get("boundingWidth", 0) as int
	var bh: int = data.get("boundingHeight", 0) as int
	var ratio: float = (data.get("compactnessRatio", 0.0) as float) * 100.0
	var devs: int = data.get("deviceCount", 0) as int
	var rts: int = data.get("routeCount", 0) as int
	var kw: int = data.get("totalPowerKw", 0) as int
	var bin_cnt: int = (data.get("boundaryInputs", []) as Array).size()
	var bout_cnt: int = (data.get("boundaryOutputs", []) as Array).size()

	_kpi_row.add_child(_kpi("占地与规模", "%d×%d" % [bw, bh], "%d 台设备 · %d 条连线" % [devs, rts], WorkbenchStyle.ACCENT))
	_kpi_row.add_child(_kpi("空间紧凑度", "%.1f%%" % ratio, "框内有效占比", WorkbenchStyle.OK))
	_kpi_row.add_child(_kpi("功耗与边界", "%d kW" % kw, "跨框入 %d · 出 %d" % [bin_cnt, bout_cnt], WorkbenchStyle.PIPE))

	_page = 0
	_rows.clear()
	for issue: Dictionary in LayoutData.records(data.get("issues", [])):
		_rows.append("检查  ·  %s  %s" % [str(issue.get("element") if issue.get("element") else ""), str(issue.get("message", ""))])
	for pair: Array in [["boundaryInputs", "入口"], ["boundaryOutputs", "出口"]]:
		for segment: Variant in data.get(pair[0], []) as Array:
			_rows.append("%s  ·  %s" % [str(pair[1]), str(segment)])
	for pair: Array in [["netInputsPerMin", "估计输入"], ["netOutputsPerMin", "估计输出"]]:
		var rates: Dictionary = data.get(pair[0], {}) as Dictionary
		for item: Variant in rates:
			var meta: Dictionary = items.get(item, {}) as Dictionary
			_rows.append("%s  ·  %s    %.2f / 分" % [str(pair[1]), str(meta.get("name", item)), rates.get(item, 0.0) as float])
	_render_rows(0)

func _render_rows(index: int) -> void:
	WorkbenchStyle.clear(_metrics)
	var pages: int = maxi(1, ceili(float(_rows.size()) / ROWS_PER_PAGE))
	_page = clampi(index, 0, pages - 1)
	var nav: HBoxContainer = HBoxContainer.new()
	nav.add_child(WorkbenchStyle.label("隔离时使用虚拟边界，速率为估算值。", WorkbenchStyle.FONT_BODY, WorkbenchStyle.BELT))
	nav.add_child(WorkbenchStyle.spacer())
	if pages > 1:
		var prev: Button = WorkbenchStyle.secondary_button("上一页", _render_rows.bind(_page - 1))
		prev.disabled = _page == 0
		nav.add_child(prev)
		nav.add_child(WorkbenchStyle.label(" %d / %d " % [_page + 1, pages]))
		var next: Button = WorkbenchStyle.secondary_button("下一页", _render_rows.bind(_page + 1))
		next.disabled = _page == pages - 1
		nav.add_child(next)
	_metrics.add_child(nav)
	if _rows.is_empty():
		_metrics.add_child(WorkbenchStyle.note("没有跨框线路或可推断的物料变化。"))
	for line: String in _rows.slice(_page * ROWS_PER_PAGE, (_page + 1) * ROWS_PER_PAGE):
		_metrics.add_child(WorkbenchStyle.framed_text(line,WorkbenchStyle.TEXT,WorkbenchStyle.STROKE,10))
	UiMotion.stagger_children(_metrics, 0.04)
