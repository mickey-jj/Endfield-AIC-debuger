class_name DeviceCatalog
extends PanelContainer
## 复刻原游戏《明日方舟：终末地》AIC 图标化建造目录（替代底栏 / 左侧大屏双形态）：
##   - 底部模式按 Z 展开时直接替代快捷底栏，绝不双层堆叠
##   - 左侧模式以大屏抽屉全高展开，2 列宽敞卡片
##   - 支持双向管理快捷槽：「+ 加入」固定至快捷槽，「✕ 删除」从快捷槽移出
##   - 严格遵守全界面字号 >= 30 规范

signal selected(definition: String)
signal pinned(definition: String, target_slot: int)
signal unpinned(definition: String)
signal dismissed

const GROUPS: Array[String] = ["加工生产", "物流分流", "仓储存取", "采集电力"]

const GROUP_IDS: Array[Array] = [
	[
		"furnance_1", "grinder_1", "mix_pool_1", "mix_pool_2", "xiranite_oven_1",
		"planter_1", "seedcollector_1", "thickener_1", "shaper_1", "component_mc_1",
		"filling_powder_mc_1", "tools_assebling_mc_1", "winder_1", "dismantler_1",
		"liquid_purifier_1", "gas_reactor_1", "transmuter_1", "transmuter_2", "magic_balancer_1",
	],
	[
		"log_splitter", "log_converger", "log_connector", "log_conditioner",
		"log_pipe_splitter", "log_pipe_converger", "log_pipe_connector", "log_pipe_conditioner",
	],
	[
		"storager_1", "unloader_1", "loader_1", "log_hongs_bus", "log_hongs_bus_source",
		"sp_hub_1", "sp_sub_hub_1", "liquid_storager_1", "gas_storager_1",
	],
	[
		"miner_2", "miner_3", "miner_4", "pump_1", "pump_2", "gas_pump_1",
		"power_diffuser_1", "power_pole_2", "power_sta_1",
	],
]

var _entries_by_id: Dictionary = {}
var _pinned_slots: Array[String] = []
var _page := 0
var _page_text: Label
var _prev: Button
var _next: Button
var _target_slot: int = -1
var _search: LineEdit
var _cat_index: int = 0
var _cat_buttons: Array[Button] = []
var _grid: GridContainer
var _bottom_mode: bool = true
var _close_btn: Button
var _slot_banner: PanelContainer
var _slot_banner_lbl: Label

func _ready() -> void:
	custom_minimum_size = Vector2(540, 420)
	add_theme_stylebox_override("panel", WorkbenchStyle.hud_panel(WorkbenchStyle.PANEL_SOLID, 18, true, 16))
	var column: VBoxContainer = VBoxContainer.new()
	column.add_theme_constant_override("separation", 12)
	add_child(column)

	var top: HBoxContainer = HBoxContainer.new()
	top.add_theme_constant_override("separation", 14)
	column.add_child(top)
	top.add_child(WorkbenchStyle.label("◆", WorkbenchStyle.FONT_TITLE, WorkbenchStyle.ACCENT))
	top.add_child(WorkbenchStyle.heading("建造目录"))

	_search = LineEdit.new()
	_search.placeholder_text = "搜索设施名称…"
	_search.custom_minimum_size = Vector2(320, 0)
	_search.clear_button_enabled = true
	_search.text_changed.connect(func(_value: String) -> void: _page = 0; _render())
	top.add_child(_search)

	var filters := HBoxContainer.new()
	column.add_child(filters)
	for i: int in range(GROUPS.size()):
		var idx: int = i
		var tb: Button = WorkbenchStyle.button(GROUPS[i], func() -> void:
			_cat_index = idx
			_page = 0
			_render()
		)
		filters.add_child(tb)
		_cat_buttons.append(tb)

	top.add_child(WorkbenchStyle.spacer())
	_close_btn = WorkbenchStyle.secondary_button("返回底栏 ✕", dismissed.emit)
	top.add_child(_close_btn)

	# 针对空槽位打开时的精准提示框（带工业边框）
	_slot_banner = PanelContainer.new()
	var sb: ChamferStyleBox = WorkbenchStyle.tactical_card(WorkbenchStyle.ACCENT, WorkbenchStyle.WELL, 10)
	sb.border_color = WorkbenchStyle.ACCENT
	sb.border_width = 1.4
	_slot_banner.add_theme_stylebox_override("panel", sb)
	_slot_banner.hide()
	var srow: HBoxContainer = HBoxContainer.new()
	srow.add_theme_constant_override("separation", 12)
	_slot_banner.add_child(srow)
	_slot_banner_lbl = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.ACCENT)
	_slot_banner_lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	srow.add_child(_slot_banner_lbl)
	srow.add_child(WorkbenchStyle.ghost_button("取消指定", func() -> void:
		_target_slot = -1
		_slot_banner.hide()
		_render()
	))
	column.add_child(_slot_banner)

	filters.add_child(WorkbenchStyle.spacer())
	_prev = WorkbenchStyle.ghost_button("上一页",_turn.bind(-1))
	_next = WorkbenchStyle.ghost_button("下一页",_turn.bind(1))
	_page_text = WorkbenchStyle.label("")
	filters.add_child(_prev)
	filters.add_child(_page_text)
	filters.add_child(_next)
	_grid = GridContainer.new()
	_grid.columns = 3
	_grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_grid.add_theme_constant_override("h_separation", 14)
	_grid.add_theme_constant_override("v_separation", 12)
	column.add_child(_grid)
	_render()

func _turn(delta: int) -> void:
	_page += delta
	_render()

func set_bottom_mode(bottom: bool) -> void:
	_bottom_mode = bottom
	if is_instance_valid(_grid):
		_grid.columns = 3 if bottom else 2
		_render()
	if is_instance_valid(_close_btn):
		_close_btn.text = "返回底栏 ✕" if bottom else "收起目录 ✕"

func set_pinned_slots(slots: Array[String]) -> void:
	_pinned_slots = slots.duplicate()
	if is_instance_valid(_grid):
		_render()

func set_target_slot(slot_idx: int) -> void:
	_target_slot = slot_idx
	if is_instance_valid(_slot_banner):
		if slot_idx >= 0:
			_slot_banner_lbl.text = "选择设施加入快捷槽 %d" % (slot_idx + 1)
			_slot_banner.show()
		else:
			_slot_banner.hide()
	if is_instance_valid(_grid):
		_render()

func set_entries(entries: Array[Dictionary]) -> void:
	_entries_by_id.clear()
	for entry: Dictionary in entries:
		var fid: String = str(entry.get("id", ""))
		if not fid.is_empty() and fid != "lab_source" and fid != "lab_sink":
			_entries_by_id[fid] = entry
	_render()

func focus_search() -> void:
	if is_instance_valid(_search):
		_search.grab_focus()
		_search.select_all()

func _group_color(cat_idx: int) -> Color:
	match cat_idx:
		0: return WorkbenchStyle.BRACKET
		1: return WorkbenchStyle.BELT
		2: return WorkbenchStyle.PIPE
		_: return WorkbenchStyle.OK

func _render() -> void:
	if not is_instance_valid(_grid):
		return
	for i: int in range(_cat_buttons.size()):
		WorkbenchStyle.apply_tab_style(_cat_buttons[i], i == _cat_index)
	WorkbenchStyle.clear(_grid)
	var query: String = _search.text.strip_edges().to_lower() if is_instance_valid(_search) else ""
	var ordered: Array[Array] = []
	if query.is_empty():
		for raw_id: Variant in GROUP_IDS[_cat_index]:
			var fid: String = str(raw_id)
			if _entries_by_id.has(fid):
				ordered.append([fid, _cat_index])
	else:
		for g_idx: int in range(GROUP_IDS.size()):
			for raw_id: Variant in GROUP_IDS[g_idx]:
				var fid: String = str(raw_id)
				if _entries_by_id.has(fid):
					var entry: Dictionary = _entries_by_id[fid] as Dictionary
					var label: String = str(entry.get("name", fid))
					if query in label.to_lower() or query in fid.to_lower():
						ordered.append([fid, g_idx])

	var per_page := (6 if _target_slot >= 0 else 9) if _bottom_mode else (12 if _target_slot >= 0 else 14)
	var pages := maxi(1, ceili(float(ordered.size())/per_page))
	_page = clampi(_page,0,pages-1)
	_prev.disabled = _page == 0
	_next.disabled = _page == pages-1
	_page_text.text = "%d / %d" % [_page+1,pages] if not ordered.is_empty() else "无匹配"
	for pair: Array in ordered.slice(_page*per_page,(_page+1)*per_page):
		var fid: String = str(pair[0])
		var g_idx: int = pair[1] as int
		var entry: Dictionary = _entries_by_id[fid] as Dictionary
		_grid.add_child(_make_card(fid, entry, _group_color(g_idx)))
	UiMotion.stagger_children(_grid, 0.015)

func _make_card(fid: String, entry: Dictionary, stripe: Color) -> PanelContainer:
	var is_pinned: bool = _pinned_slots.has(fid)
	var card: PanelContainer = PanelContainer.new()
	card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var card_sb: ChamferStyleBox = WorkbenchStyle.tactical_card(WorkbenchStyle.ACCENT if is_pinned else stripe, WorkbenchStyle.CARD, 10)
	card_sb.bracket_color = WorkbenchStyle.ACCENT if is_pinned else WorkbenchStyle.BRACKET
	card_sb.border_width = 1.5
	card.add_theme_stylebox_override("panel", card_sb)
	var row: HBoxContainer = HBoxContainer.new()
	row.add_theme_constant_override("separation", 10)
	card.add_child(row)

	var icon_box: TextureRect = TextureRect.new()
	icon_box.texture = GameAssets.device_icon(fid)
	icon_box.custom_minimum_size = Vector2(64, 64)
	icon_box.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	icon_box.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	icon_box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	row.add_child(icon_box)

	var label: String = str(entry.get("name", fid))
	var sz_raw: Variant = entry.get("size")
	var sz_txt: String = ""
	if sz_raw is Dictionary:
		var sz_d: Dictionary = sz_raw as Dictionary
		sz_txt = "%d×%d" % [sz_d.get("x", 1) as int, sz_d.get("y", 1) as int]
	var pick: Button = WorkbenchStyle.ghost_button("%s  %s" % [label, sz_txt] if not sz_txt.is_empty() else label, selected.emit.bind(fid))
	pick.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	pick.alignment = HORIZONTAL_ALIGNMENT_LEFT
	pick.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	pick.tooltip_text = "点击立即放置 %s (%s)" % [label, sz_txt]
	row.add_child(pick)

	if is_pinned:
		var rm_btn: Button = WorkbenchStyle.secondary_button("✕ 移出", func() -> void:
			unpinned.emit(fid)
		)
		var rm_sb: ChamferStyleBox = WorkbenchStyle.box(Color("#2A1B1E", 0.94), WorkbenchStyle.ALERT, 10, 0)
		rm_sb.cut_br = 8.0
		rm_sb.border_width = 1.5
		rm_btn.add_theme_stylebox_override("normal", rm_sb)
		rm_btn.add_theme_color_override("font_color", WorkbenchStyle.ALERT)
		rm_btn.tooltip_text = "从底部快捷建造栏移除"
		row.add_child(rm_btn)
	else:
		var add_btn: Button = WorkbenchStyle.secondary_button("+ 加入", func() -> void:
			var slot_here: int = _target_slot
			_target_slot = -1
			if is_instance_valid(_slot_banner):
				_slot_banner.hide()
			pinned.emit(fid, slot_here)
		)
		add_btn.tooltip_text = "固定至底部快捷建造栏（1–6 槽）"
		row.add_child(add_btn)
	return card
