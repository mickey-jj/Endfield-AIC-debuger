class_name BriefPanel
extends PanelContainer

signal dismissed
signal jump_to(element: String, seconds: float)

var _trace: Dictionary = {}
var _alternate: Dictionary = {}
var _result: Dictionary = {}
var _items: Dictionary = {}
var _picker: OptionButton
var _branch: OptionButton
var _legend_a: Label
var _legend_b: Label
var _chart: BriefChart
var _stats: Label
var _events: VBoxContainer
var _assumptions: Label
var _time: float = 0.0

func _ready() -> void:
	custom_minimum_size = Vector2(1640, 912)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 24))
	var content: VBoxContainer = VBoxContainer.new()
	content.add_theme_constant_override("separation", 12)
	add_child(content)
	var top: HBoxContainer = HBoxContainer.new()
	content.add_child(top)
	top.add_child(WorkbenchStyle.heading("工业简报 · 时序示波器", WorkbenchStyle.FONT_HERO))
	top.add_child(WorkbenchStyle.spacer())
	top.add_child(WorkbenchStyle.ghost_button("关闭", dismissed.emit))
	var controls: HBoxContainer = HBoxContainer.new()
	content.add_child(controls)
	_picker = OptionButton.new()
	_picker.custom_minimum_size.x = 500
	_picker.fit_to_longest_item = false
	_picker.item_selected.connect(func(_index: int) -> void: _plot())
	controls.add_child(_picker)
	_branch = OptionButton.new()
	_branch.add_item("排出优先")
	_branch.add_item("生产优先")
	_branch.item_selected.connect(func(_index: int) -> void: _plot())
	controls.add_child(_branch)
	_legend_a = WorkbenchStyle.label("■ 累计产出", WorkbenchStyle.FONT_BODY, WorkbenchStyle.ACCENT)
	controls.add_child(_legend_a)
	_legend_b = WorkbenchStyle.label("■ 累计消耗", WorkbenchStyle.FONT_BODY, WorkbenchStyle.PIPE)
	controls.add_child(_legend_b)
	_chart = BriefChart.new()
	content.add_child(_chart)
	_stats = WorkbenchStyle.note("尚无结果", WorkbenchStyle.ACCENT)
	content.add_child(_stats)
	var settings: CheckButton = CheckButton.new()
	settings.text = "试算条件"
	settings.focus_mode = Control.FOCUS_NONE
	content.add_child(settings)
	_assumptions = WorkbenchStyle.note("")
	_assumptions.hide()
	content.add_child(_assumptions)
	settings.toggled.connect(func(show: bool) -> void: _assumptions.visible = show and not _assumptions.text.is_empty())
	var scroller: ScrollContainer = ScrollContainer.new()
	scroller.custom_minimum_size.y = 140
	scroller.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content.add_child(scroller)
	_events = VBoxContainer.new()
	_events.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_events.add_theme_constant_override("separation", 8)
	scroller.add_child(_events)

static func _dict(value: Variant) -> Dictionary:
	return value as Dictionary if value is Dictionary else {}

func display(result: Dictionary, items: Dictionary, seconds: float) -> void:
	_result = result
	_items = items
	var policy: Variant = result.get("assumptions")
	var notes: PackedStringArray = PackedStringArray()
	if policy is Array:
		for note: Variant in (policy as Array):
			if note is String:
				notes.append(note as String)
	_assumptions.text = " ".join(notes)
	_assumptions.hide()
	_time = seconds
	var primary: Variant = result.get("trace")
	var alternate: Variant = result.get("alternative")
	_trace = primary as Dictionary if primary is Dictionary else {}
	_alternate = alternate as Dictionary if alternate is Dictionary else {}
	var dense: bool = str(_trace.get("order", "")) == "Dense"
	_branch.visible = not dense and not _alternate.is_empty()
	_legend_a.text = "■ 产速/分" if dense else "■ 累计产出"
	_legend_b.text = "■ 耗速/分" if dense else "■ 累计消耗"
	_picker.clear()
	if _trace.is_empty():
		_picker.add_item("无可用仿真")
	else:
		var found: Dictionary = {}
		for sample: Dictionary in LayoutData.records(_trace.get("samples", [])):
			if dense:
				var warehouse: Dictionary = sample.get("warehouse", {}) as Dictionary
				found.merge(warehouse.get("stock", {}) as Dictionary, true)
				found.merge(warehouse.get("throughput", {}) as Dictionary, true)
			else:
				for field: String in ["produced", "consumed", "delivered"]:
					var amounts: Dictionary = sample.get(field, {}) as Dictionary
					found.merge(amounts, true)
		for item: Variant in found:
			var definition: Dictionary = _items.get(item, {}) as Dictionary
			_picker.add_item(definition.get("name", item) as String)
			_picker.set_item_metadata(_picker.item_count - 1, item)
		if _picker.item_count == 0:
			_picker.add_item("没有物料变化")
	_picker.select(0)
	_branch.set_item_disabled(1, _alternate.is_empty())
	_branch.set_item_text(0, "生产优先" if _trace.get("order") == "CommitFirst" else "排出优先")
	_branch.select(0)
	_plot()

func set_clock(seconds: float) -> void:
	_time = seconds
	_update_cursor()

func _plot() -> void:
	var current: Dictionary = _alternate if _branch.selected == 1 else _trace
	var key: Variant = _picker.get_selected_metadata()
	var samples: Array[Dictionary] = LayoutData.records(current.get("samples", []))
	var dense: bool = str(current.get("order", "")) == "Dense"
	_chart.first.clear()
	_chart.second.clear()
	_chart.times.clear()
	for sample: Dictionary in samples:
		_chart.times.append((sample.get("atMs", 0) as float) / 1000.0)
		if dense:
			var throughput: Dictionary = _dict(_dict(sample.get("warehouse")).get("throughput"))
			var rates: Dictionary = _dict(throughput.get(key))
			_chart.first.append(rates.get("producedPerMinute", 0) as float)
			_chart.second.append(rates.get("consumedPerMinute", 0) as float)
		else:
			var produced: Dictionary = sample.get("produced", {}) as Dictionary
			var consumed: Dictionary = sample.get("consumed", {}) as Dictionary
			_chart.first.append(produced.get(key, 0) as float)
			_chart.second.append(consumed.get(key, 0) as float)
	_chart.seconds = (current.get("clockMs", 0) as int) / 1000
	_update_cursor()
	_show_events(current)

func _update_cursor() -> void:
	var key: Variant = _picker.get_selected_metadata()
	var current: Dictionary = _alternate if _branch.selected == 1 else _trace
	var samples: Array = current.get("samples", []) as Array
	var dense: bool = str(current.get("order", "")) == "Dense"
	_chart.clock = _time
	_chart.queue_redraw()
	if samples.is_empty():
		_stats.text = "尚无结果"
	else:
		var sample_index: int = maxi(0, _chart.times.bsearch(_time, false) - 1)
		var record: Dictionary = samples[sample_index] as Dictionary
		if dense:
			var warehouse: Dictionary = record.get("warehouse", {}) as Dictionary
			var stock: Dictionary = warehouse.get("stock", {}) as Dictionary
			var throughput: Dictionary = _dict(warehouse.get("throughput"))
			var rates: Dictionary = _dict(throughput.get(key))
			_stats.text = "采样 %s  ·  产速 %.1f/分  ·  耗速 %.1f/分  ·  仓库库存 %d" % [
				LayoutData.timestamp(_chart.times[sample_index]),
				rates.get("producedPerMinute", 0) as float, rates.get("consumedPerMinute", 0) as float,
				stock.get(key, 0) as int]
		else:
			var delivered: Dictionary = record.get("delivered", {}) as Dictionary
			var stock: Dictionary = record.get("stock", {}) as Dictionary
			var theory: float = 0.0
			for rate: Dictionary in LayoutData.records(_result.get("theoretical", [])):
				if rate.get("item") == key:
					theory = rate.get("productionPerMinute", 0.0) as float
			_stats.text = "采样 %s  ·  产出 %.0f  ·  消耗 %.0f  ·  送达 %d  ·  库存 %d  ·  理论 %.1f/分" % [
				LayoutData.timestamp(_chart.times[sample_index]), _chart.first[sample_index], _chart.second[sample_index], delivered.get(key, 0), stock.get(key, 0), theory]

func _show_events(current: Dictionary) -> void:
	WorkbenchStyle.clear(_events)
	if current.get("eventsTruncated", false):
		_events.add_child(WorkbenchStyle.note("共 %d 条事件，展示首尾与关键状态，回放仅供定位。" % (current["eventCount"] as int), WorkbenchStyle.BELT))
	for event: Dictionary in LayoutData.records(current.get("events", [])):
		var at: float = (event.get("atMs", 0) as float) / 1000.0
		var cause: Variant = event.get("cause")
		var caption: String = "%s   %s" % [LayoutData.timestamp(at), event.get("details", "")]
		var node: String = cause as String if cause is String else event.get("device", "") as String
		var button: Button = WorkbenchStyle.secondary_button(caption, jump_to.emit.bind(node, at))
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		button.tooltip_text = caption
		_events.add_child(button)
	if _events.get_child_count() == 0:
		_events.add_child(WorkbenchStyle.note("当前时序没有记录异常事件。",WorkbenchStyle.MUTED))
	UiMotion.stagger_children(_events)
