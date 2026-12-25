class_name WorkspaceOverviewPage
extends PanelContainer
## 多基地整体运行总览与全局产速仪表板（KPI 大数字卡片 + 比例进度条 + 4 页分页，严格 >= 30 号字）：
##   1. 各基地并行运行状态与一键切换
##   2. 全大区全局每分钟产速 / 消耗 / 净盈余（带官方 3D 物品图标与平衡条）
##   共享仓库期初期末对照
##   4. 跨基地瓶颈定位

signal dismissed
signal switch_base(base_id: String)
signal jump_bottleneck(base_id: String, device_id: String, at_sec: float)
signal run_workspace_sim
signal open_add_base

const PER_PAGE: int = 4

var _tab: int = 0
var _page: int = 0
var _period: int = 0
var _tab_btns: Array[Button] = []
var _kpi_row: HBoxContainer
var _body: VBoxContainer
var _pager_row: HBoxContainer
var _pager_lbl: Label
var _prev_btn: Button
var _next_btn: Button

var _workspace: Dictionary = {}
var _sim_result: Dictionary = {}
var _items: Dictionary = {}

func _ready() -> void:
	custom_minimum_size = Vector2(1720, 964)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 24))
	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 14)
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	top.add_child(WorkbenchStyle.heading("全局分析", WorkbenchStyle.FONT_HERO))
	top.add_child(WorkbenchStyle.spacer())
	top.add_child(WorkbenchStyle.primary_button("▶ 全基地并行仿真", run_workspace_sim.emit))
	top.add_child(WorkbenchStyle.secondary_button("+ 新增基地", func() -> void:
		dismissed.emit()
		open_add_base.emit()
	))
	top.add_child(WorkbenchStyle.ghost_button("关闭 ✕", dismissed.emit))

	_kpi_row = HBoxContainer.new()
	_kpi_row.add_theme_constant_override("separation", 16)
	root.add_child(_kpi_row)

	var tabs: HBoxContainer = HBoxContainer.new()
	tabs.add_theme_constant_override("separation", 12)
	root.add_child(tabs)
	for pair: Array in [[0, "基地运行"], [1, "产耗统计"], [2, "共享仓库"], [3, "瓶颈定位"]]:
		var idx: int = pair[0] as int
		var btn: Button = WorkbenchStyle.button(str(pair[1]), func() -> void:
			_tab = idx
			_page = 0
			_render()
		)
		btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		tabs.add_child(btn)
		_tab_btns.append(btn)

	root.add_child(HSeparator.new())
	_body = VBoxContainer.new()
	_body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_body.add_theme_constant_override("separation", 12)
	root.add_child(_body)

	_pager_row = HBoxContainer.new()
	_prev_btn = WorkbenchStyle.secondary_button("← 上一页", func() -> void: _page = maxi(0, _page - 1); _render())
	_pager_row.alignment = BoxContainer.ALIGNMENT_CENTER
	_pager_row.add_theme_constant_override("separation",24)
	_pager_row.add_child(_prev_btn)
	_pager_lbl = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED)
	_pager_row.add_child(_pager_lbl)
	_next_btn = WorkbenchStyle.secondary_button("下一页 →", func() -> void: _page += 1; _render())
	_pager_row.add_child(_next_btn)
	root.add_child(_pager_row)

func display(workspace: Dictionary, sim_result: Dictionary, items: Dictionary, tab: int = -1) -> void:
	_workspace = workspace
	_sim_result = sim_result
	_period = 0
	_items = items
	if tab >= 0:
		_tab = clampi(tab, 0, 3)
		_page = 0
	if is_instance_valid(_body):
		_render()

func _make_kpi_card(title: String, value_txt: String, sub_txt: String, accent: Color, ratio: float = -1.0) -> PanelContainer:
	var card: PanelContainer = PanelContainer.new()
	card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(accent, WorkbenchStyle.WELL, 14))
	var col: VBoxContainer = VBoxContainer.new()
	col.add_theme_constant_override("separation", 4)
	card.add_child(col)
	col.add_child(WorkbenchStyle.label(title, WorkbenchStyle.FONT_MIN, WorkbenchStyle.MUTED))
	var val_row: HBoxContainer = HBoxContainer.new()
	col.add_child(val_row)
	val_row.add_child(WorkbenchStyle.kpi_label(value_txt, WorkbenchStyle.FONT_KPI, accent))
	if not sub_txt.is_empty():
		var sl: Label = WorkbenchStyle.label(sub_txt, WorkbenchStyle.FONT_MIN, WorkbenchStyle.TEXT)
		sl.size_flags_vertical = Control.SIZE_SHRINK_END
		val_row.add_child(sl)
	if ratio >= 0.0:
		var track: PanelContainer = PanelContainer.new()
		track.custom_minimum_size = Vector2(0, 10)
		track.add_theme_stylebox_override("panel", WorkbenchStyle.box(Color("#1A2228"), WorkbenchStyle.STROKE, 0, 0))
		var bounds: Control = Control.new()
		track.add_child(bounds)
		var fill: ColorRect = ColorRect.new()
		fill.color = accent
		fill.anchor_right = clampf(ratio, 0.0, 1.0)
		fill.anchor_bottom = 1.0
		bounds.add_child(fill)
		col.add_child(track)
	return card

func _render() -> void:
	if not is_instance_valid(_body):
		return
	for i: int in range(_tab_btns.size()):
		WorkbenchStyle.apply_tab_style(_tab_btns[i], i == _tab)
	WorkbenchStyle.clear(_kpi_row)
	WorkbenchStyle.clear(_body)
	var bases: Array[Dictionary] = LayoutData.records(_workspace.get("bases", []))
	var ws_name: String = str(_workspace.get("name", "多基地工业群"))

	_kpi_row.add_child(_make_kpi_card(ws_name, "%d 座" % bases.size(), "尚未仿真" if _sim_result.is_empty() else "仿真 " + LayoutData.duration((_sim_result["seconds"] as int)), WorkbenchStyle.ACCENT))
	if _sim_result.is_empty():
		_kpi_row.add_child(_make_kpi_card("全区电网负荷", "-- kW", "待执行并行仿真", WorkbenchStyle.PIPE, 0.0))
		_kpi_row.add_child(_make_kpi_card("瓶颈告警", "--", "点击右上角启动推演", WorkbenchStyle.MUTED))
	else:
		var load_kw: int = _sim_result.get("totalPowerLoadKw", 0) as int
		var gen_kw: int = maxi(1, _sim_result.get("totalPowerGenKw", 0) as int)
		var b_count: int = _sim_result.get("bottleneckCount", LayoutData.records(_sim_result.get("bottlenecks", [])).size()) as int
		var p_ratio: float = float(load_kw) / float(gen_kw)
		var p_col: Color = WorkbenchStyle.ALERT if p_ratio > 0.95 else WorkbenchStyle.PIPE
		_kpi_row.add_child(_make_kpi_card("全区电网负荷", "%d / %d" % [load_kw, gen_kw], "kW (%.0f%%)" % (p_ratio * 100.0), p_col, p_ratio))
		_kpi_row.add_child(_make_kpi_card("跨基地瓶颈", "%d 次" % b_count, "未记录告警" if b_count == 0 else "点击第4页定位", WorkbenchStyle.OK if b_count == 0 else WorkbenchStyle.ALERT))

	if _tab == 0:
		_render_bases(bases)
	elif _tab == 1:
		_render_rates()
	elif _tab == 2:
		_render_warehouse()
	else:
		_render_bottlenecks()
	UiMotion.stagger_children(_body, 0.03)

func _render_bases(bases: Array[Dictionary]) -> void:
	var reports_by_id: Dictionary = {}
	for rep: Dictionary in LayoutData.records(_sim_result.get("bases", [])):
		reports_by_id[str(rep.get("baseId", ""))] = rep
	var total_pages: int = maxi(1, ceili(float(bases.size()) / float(PER_PAGE)))
	_page = clampi(_page, 0, total_pages - 1)
	var start: int = _page * PER_PAGE
	var stop: int = mini(bases.size(), start + PER_PAGE)
	for i: int in range(start, stop):
		var b: Dictionary = bases[i]
		var bid: String = str(b.get("id", ""))
		var lay: Dictionary = b.get("layout", {}) as Dictionary
		var rep: Dictionary = reports_by_id.get(bid, {}) as Dictionary
		var blk: int = rep.get("blockedCount", 0) as int if not rep.is_empty() else 0
		var accent: Color = WorkbenchStyle.PIPE if rep.is_empty() else (WorkbenchStyle.OK if blk == 0 else WorkbenchStyle.ALERT)
		var card: PanelContainer = PanelContainer.new()
		card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(accent, WorkbenchStyle.CARD, 14))
		var row: HBoxContainer = HBoxContainer.new()
		card.add_child(row)
		var info_txt: String = "%s   [%d×%d]   %d 台设备" % [
			str(b.get("name", bid)), lay.get("width", 0) as int, lay.get("height", 0) as int,
			LayoutData.records(lay.get("devices", [])).size()
		]
		if not rep.is_empty():
			var state_txt: String = "正常" if blk == 0 else "堵塞 %d 台" % blk
			info_txt += "   ·   电力 %d/%d kW   ·   %s" % [rep.get("powerLoadKw", 0) as int, rep.get("powerGenKw", 0) as int, state_txt]
		var lbl: Label = WorkbenchStyle.label(info_txt, WorkbenchStyle.FONT_BODY, WorkbenchStyle.TEXT)
		lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(lbl)
		row.add_child(WorkbenchStyle.secondary_button("切换至此基地 →", func() -> void:
			dismissed.emit()
			switch_base.emit(bid)
		))
		_body.add_child(card)
	_update_pager(total_pages)

func _period_row() -> HBoxContainer:
	var row: HBoxContainer = HBoxContainer.new()
	row.add_theme_constant_override("separation", 14)
	var picker: OptionButton = OptionButton.new()
	picker.add_item("全程累计")
	picker.add_item("平均每分钟")
	var days: int = (_sim_result.get("seconds", 0) as int) / 86400
	for day: int in range(1, days + 1):
		picker.add_item("第 %d 天" % day)
	picker.select(_period)
	picker.item_selected.connect(func(idx: int) -> void:
		_period = idx
		_page = 0
		_render()
	)
	row.add_child(picker)
	row.add_child(WorkbenchStyle.spacer())
	for pair: Array in [["产出",WorkbenchStyle.OK],["消耗",WorkbenchStyle.BELT],["净产出",WorkbenchStyle.TEXT]]:
		var label := WorkbenchStyle.label(str(pair[0]),30,pair[1] as Color)
		label.custom_minimum_size.x = 218
		label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		row.add_child(label)
	row.add_child(Control.new())
	return row

func _amounts(series: Array[Dictionary], field: String, rate_key: String) -> Dictionary:
	if _period == 1:
		return _sim_result.get(rate_key, {}) as Dictionary
	var totals: Dictionary = (series.back() as Dictionary).get(field, {}) as Dictionary
	if _period == 0:
		return totals
	var end_ms: int = (_period - 1) * 86400000
	var previous: Dictionary = {}
	var current: Dictionary = {}
	for sample: Dictionary in series:
		if end_ms > 86400000 and sample.get("atMs") == end_ms - 86400000:
			previous = sample.get(field, {}) as Dictionary
		if sample.get("atMs") == end_ms:
			current = sample.get(field, {}) as Dictionary
			break
	var difference: Dictionary = {}
	for item: Variant in totals:
		difference[item] = (current.get(item, 0) as int) - (previous.get(item, 0) as int)
	return difference

func _render_rates() -> void:
	if _sim_result.is_empty():
		_body.add_child(WorkbenchStyle.note("尚未执行多基地并行仿真，请点击右上角「▶ 全基地并行仿真」。", WorkbenchStyle.BELT))
		_update_pager(1)
		return
	var series: Array[Dictionary] = LayoutData.records(_sim_result.get("warehouseTimeline", []))
	if series.is_empty():
		_body.add_child(WorkbenchStyle.note("没有可用的产耗记录。"))
		_update_pager(1)
		return
	var prod: Dictionary = _amounts(series, "produced", "globalProducedPerMin")
	var cons: Dictionary = _amounts(series, "consumed", "globalConsumedPerMin")
	var net: Dictionary = prod.duplicate()
	net.merge(cons)
	_body.add_child(_period_row())
	var keys: Array[String] = []
	for k: Variant in net.keys():
		keys.append(str(k))
	keys.sort()
	if keys.is_empty():
		_body.add_child(WorkbenchStyle.note("本次仿真暂无物品产出或消耗记录。", WorkbenchStyle.MUTED))
		_update_pager(1)
		return
	var total_pages: int = maxi(1, ceili(float(keys.size()) / float(PER_PAGE)))
	_page = clampi(_page, 0, total_pages - 1)
	var peak := 1.0
	for key: String in keys:
		peak = maxf(peak,maxf(prod.get(key,0) as float,cons.get(key,0) as float))
	var start: int = _page * PER_PAGE
	var stop: int = mini(keys.size(), start + PER_PAGE)
	for i: int in range(start, stop):
		var iid: String = keys[i]
		var imeta: Dictionary = _items.get(iid, {}) as Dictionary
		var p_val: float = prod.get(iid, 0.0) as float
		var c_val: float = cons.get(iid, 0.0) as float
		var n_val: float = p_val - c_val
		var net_col: Color = WorkbenchStyle.OK if n_val >= 0.0 else WorkbenchStyle.ALERT
		var card: PanelContainer = PanelContainer.new()
		card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(net_col, WorkbenchStyle.CARD, 12))
		var row: HBoxContainer = HBoxContainer.new()
		row.add_theme_constant_override("separation", 16)
		card.add_child(row)
		var tex: Texture2D = GameAssets.item_icon(iid)
		if tex != null:
			var ir: TextureRect = TextureRect.new()
			ir.texture = tex
			ir.custom_minimum_size = Vector2(48, 48)
			ir.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
			ir.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
			row.add_child(ir)
		var name_lbl: Label = WorkbenchStyle.label(str(imeta.get("name", iid)))
		name_lbl.custom_minimum_size.x = 420.0
		name_lbl.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		row.add_child(name_lbl)

		# 产耗对比条
		var max_flow: float = peak
		var bar_box: Control = Control.new()
		bar_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		bar_box.custom_minimum_size = Vector2(180, 16)
		for lane: int in range(2):
			var bar_fill: ColorRect = ColorRect.new()
			bar_fill.color = WorkbenchStyle.OK if lane == 0 else WorkbenchStyle.BELT
			bar_fill.anchor_right = (p_val if lane == 0 else c_val) / max_flow
			bar_fill.anchor_top = 0.22 + lane * 0.34
			bar_fill.anchor_bottom = bar_fill.anchor_top + 0.20
			bar_box.add_child(bar_fill)
		row.add_child(bar_box)

		var p_lbl: Label = WorkbenchStyle.mono_label("0" if p_val == 0.0 else ("+%.3f" if _period == 1 else "+%.0f") % p_val, WorkbenchStyle.FONT_BODY, WorkbenchStyle.OK)
		p_lbl.custom_minimum_size.x = 216.0
		p_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		row.add_child(p_lbl)
		var c_lbl: Label = WorkbenchStyle.mono_label("0" if c_val == 0.0 else ("-%.3f" if _period == 1 else "-%.0f") % c_val, WorkbenchStyle.FONT_BODY, WorkbenchStyle.BELT)
		c_lbl.custom_minimum_size.x = 216.0
		c_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		row.add_child(c_lbl)
		var n_lbl: Label = WorkbenchStyle.mono_label("0" if n_val == 0.0 else ("%+.3f" if _period == 1 else "%+.0f") % n_val, WorkbenchStyle.FONT_BODY, net_col)
		n_lbl.custom_minimum_size.x = 216.0
		n_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		row.add_child(n_lbl)
		_body.add_child(card)
	_update_pager(total_pages)

func _render_warehouse() -> void:
	var initial: Dictionary = _workspace.get("sharedWarehouse", {}) as Dictionary
	var before: Dictionary = initial.get("stock", {}) as Dictionary
	var final: Dictionary = _sim_result.get("finalWarehouse", initial) as Dictionary
	var after: Dictionary = final.get("stock", {}) as Dictionary
	var ids: Dictionary = before.duplicate()
	ids.merge(after)
	var keys: Array = ids.keys()
	keys.sort()
	var capacity: int = (initial.get("capacityByItem", 0) as int)
	var pages: int = maxi(1, ceili(float(keys.size()) / PER_PAGE))
	_page = clampi(_page, 0, pages - 1)
	_body.add_child(WorkbenchStyle.label("各品类容量 %d    ·    %s" % [capacity,
		"初始库存，运行后可查看变化" if _sim_result.is_empty() else "期初 → 期末    /    库存变化"], WorkbenchStyle.FONT_BODY, WorkbenchStyle.PIPE))
	if keys.is_empty():
		_body.add_child(WorkbenchStyle.note("仓库暂无库存记录。"))
	for i: int in range(_page * PER_PAGE, mini(keys.size(), (_page + 1) * PER_PAGE)):
		var iid: String = str(keys[i])
		var meta: Dictionary = _items.get(iid, {}) as Dictionary
		var start: int = (before.get(iid, 0) as int)
		var end: int = (after.get(iid, 0) as int)
		var accent: Color = WorkbenchStyle.PIPE
		var status: String = ""
		if not _sim_result.is_empty() and (end >= capacity or (start > 0 and end == 0)):
			status = "满仓" if end >= capacity else "耗尽"
			accent = WorkbenchStyle.ALERT
		var card: PanelContainer = PanelContainer.new()
		card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(accent, WorkbenchStyle.CARD, 12))
		var row: HBoxContainer = HBoxContainer.new()
		card.add_child(row)
		var label: Label = WorkbenchStyle.label(str(meta.get("name", iid)))
		label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		row.add_child(label)
		var amount: String = str(start) if _sim_result.is_empty() else "%d → %d    /    %+d    %s" % [start, end, end - start, status]
		row.add_child(WorkbenchStyle.label(amount, WorkbenchStyle.FONT_BODY, accent))
		_body.add_child(card)
	_update_pager(pages)

func _render_bottlenecks() -> void:
	if _sim_result.is_empty():
		_body.add_child(WorkbenchStyle.note("运行全基地仿真后，可在这里查看故障发生时间并定位设备。"))
		_update_pager(1)
		return
	var bottlenecks: Array[Dictionary] = LayoutData.records(_sim_result.get("bottlenecks", []))
	if _sim_result.get("bottlenecksTruncated", false):
		_body.add_child(WorkbenchStyle.note("下列为关键事件摘要，每个基地最多列出 6 条。", WorkbenchStyle.BELT))
	if bottlenecks.is_empty():
		var empty := VBoxContainer.new()
		empty.size_flags_vertical = Control.SIZE_EXPAND_FILL
		empty.alignment = BoxContainer.ALIGNMENT_CENTER
		_body.add_child(empty)
		for text: String in ["未发现瓶颈","本次仿真没有记录跨基地堵塞或断电事件。"]:
			var label := WorkbenchStyle.label(text,42 if text == "未发现瓶颈" else 30,WorkbenchStyle.OK if text == "未发现瓶颈" else WorkbenchStyle.MUTED)
			label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
			empty.add_child(label)
		_update_pager(1)
		return
	var total_pages: int = maxi(1, ceili(float(bottlenecks.size()) / 3.0))
	_page = clampi(_page, 0, total_pages - 1)
	for i: int in range(_page * 3, mini(bottlenecks.size(), (_page + 1) * 3)):
		var bn: Dictionary = bottlenecks[i]
		var card: PanelContainer = PanelContainer.new()
		card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.ALERT, WorkbenchStyle.CARD, 12))
		var row: HBoxContainer = HBoxContainer.new()
		card.add_child(row)
		var sec: float = (bn.get("atMs", 0) as float) / 1000.0
		var txt: Label = WorkbenchStyle.note("[%s] %s · %s" % [str(bn.get("baseName", "")), LayoutData.timestamp(sec), str(bn.get("details", ""))], WorkbenchStyle.ALERT)
		txt.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(txt)
		var bid: String = str(bn.get("baseId", ""))
		var did: String = str(bn.get("deviceId", ""))
		row.add_child(WorkbenchStyle.primary_button("⚡ 定位基地", func() -> void:
			dismissed.emit()
			jump_bottleneck.emit(bid, did, sec)
		))
		_body.add_child(card)
	_update_pager(total_pages)

func _update_pager(total_pages: int) -> void:
	_pager_row.visible = total_pages > 1
	_pager_lbl.text = "第 %d / %d 页" % [_page + 1, total_pages]
	_prev_btn.disabled = _page <= 0
	_next_btn.disabled = _page >= total_pages - 1
