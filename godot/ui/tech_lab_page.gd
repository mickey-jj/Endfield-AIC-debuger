class_name TechLabPage
extends PanelContainer
## 配平最小体积模块化产线库（6 套）+ 社区「赤石科技」高阶实验室（7 套）。
## 右侧内置实时只读产线缩略图预览（消除大面积留白），严格执行 >= 30 号字与 3 页分页说明。

signal dismissed
signal load_preset(layout: Dictionary, title: String, auto_speed: float)
signal edit_in_blueprint(layout: Dictionary)

var _catalog: Dictionary = {"modularLines": [], "techLab": []}
var _definitions: Dictionary = {}
var _items: Dictionary = {}
var _recipes: Dictionary = {}
var _mode: int = 0
var _sub_tab: int = 0
var _selected: Dictionary = {}

var _mode_btns: Array[Button] = []
var _list_box: VBoxContainer
var _title_lbl: Label
var _meta_lbl: Label
var _preview_board: FactoryCanvas
var _sub_btns: Array[Button] = []
var _detail_text: Label
var _actions: HBoxContainer

func _ready() -> void:
	custom_minimum_size = Vector2(1770, 984)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 24))
	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 12)
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	top.add_child(WorkbenchStyle.heading("产线案例库", WorkbenchStyle.FONT_HERO))
	top.add_child(WorkbenchStyle.spacer())
	for pair: Array in [[0, "配平模块库 (6)"], [1, "赤石科技 (7)"]]:
		var idx: int = pair[0] as int
		var mb: Button = WorkbenchStyle.button(str(pair[1]), func() -> void:
			_mode = idx
			_sub_tab = 0
			_render_list()
		)
		top.add_child(mb)
		_mode_btns.append(mb)
	top.add_child(WorkbenchStyle.ghost_button("关闭 ✕", dismissed.emit))

	root.add_child(HSeparator.new())

	var split: HBoxContainer = HBoxContainer.new()
	split.size_flags_vertical = Control.SIZE_EXPAND_FILL
	split.add_theme_constant_override("separation", 20)
	root.add_child(split)

	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.custom_minimum_size = Vector2(576, 0)
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	split.add_child(scroll)

	_list_box = VBoxContainer.new()
	_list_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_list_box.add_theme_constant_override("separation", 8)
	scroll.add_child(_list_box)

	var right: PanelContainer = PanelContainer.new()
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	right.size_flags_vertical = Control.SIZE_EXPAND_FILL
	right.add_theme_stylebox_override("panel", WorkbenchStyle.box(WorkbenchStyle.WELL, WorkbenchStyle.STROKE, 18, 10))
	split.add_child(right)

	var rcol: VBoxContainer = VBoxContainer.new()
	rcol.add_theme_constant_override("separation", 10)
	right.add_child(rcol)

	_title_lbl = WorkbenchStyle.heading("请选择左侧方案",42)
	rcol.add_child(_title_lbl)
	_meta_lbl = WorkbenchStyle.note("", WorkbenchStyle.PIPE)
	rcol.add_child(_meta_lbl)

	# 实时结构缩略图预览区
	var preview_frame: PanelContainer = PanelContainer.new()
	preview_frame.custom_minimum_size = Vector2(0, 294)
	preview_frame.add_theme_stylebox_override("panel", WorkbenchStyle.box(Color("#0D1216"), WorkbenchStyle.STROKE_BRIGHT, 4, 0))
	rcol.add_child(preview_frame)
	_preview_board = FactoryCanvas.new()
	_preview_board.preview_only = true
	_preview_board.show_labels = false
	_preview_board.show_power_aura = false
	_preview_board.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	preview_frame.add_child(_preview_board)

	var sub_row: HBoxContainer = HBoxContainer.new()
	rcol.add_child(sub_row)
	for pair: Array in [[0, "核心原理"], [1, "运作与观察"], [2, "用途与风险"]]:
		var sidx: int = pair[0] as int
		var sb: Button = WorkbenchStyle.button(str(pair[1]), func() -> void:
			_sub_tab = sidx
			_render_detail()
			UiMotion.snap_focus(_detail_text)
		)
		sb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		sub_row.add_child(sb)
		_sub_btns.append(sb)

	rcol.add_child(HSeparator.new())
	_detail_text = WorkbenchStyle.note("", WorkbenchStyle.TEXT)
	_detail_text.size_flags_vertical = Control.SIZE_EXPAND_FILL
	rcol.add_child(_detail_text)

	_actions = HBoxContainer.new()
	_actions.add_theme_constant_override("separation", 12)
	rcol.add_child(_actions)
	_render_list()

func set_render_registry(definitions: Dictionary, items: Dictionary, recipes_index: Dictionary) -> void:
	_definitions = definitions
	_items = items
	_recipes = recipes_index
	if is_instance_valid(_preview_board):
		_preview_board.definitions = definitions
		_preview_board.items_map = items
		_preview_board.recipes_map = recipes_index
		_update_preview()

func set_catalog(cat: Dictionary) -> void:
	_catalog = cat
	if is_instance_valid(_list_box):
		_render_list()

func open_tab(mode_index: int) -> void:
	_mode = clampi(mode_index, 0, 1)
	_sub_tab = 0
	if is_instance_valid(_list_box):
		_render_list()

func _render_list() -> void:
	for i: int in range(_mode_btns.size()):
		WorkbenchStyle.apply_tab_style(_mode_btns[i], i == _mode)
	WorkbenchStyle.clear(_list_box)
	var key: String = "modularLines" if _mode == 0 else "techLab"
	var entries: Array[Dictionary] = LayoutData.records(_catalog.get(key, []))
	if entries.is_empty():
		_list_box.add_child(WorkbenchStyle.note("正在从 Scala 3 后端加载预设库……", WorkbenchStyle.BELT))
		_selected = {}
		_render_detail()
		return
	if _selected.is_empty() or not entries.has(_selected):
		_selected = entries[0]
	for entry: Dictionary in entries:
		var title: String = str(entry.get("title", "未命名"))
		var fp: String = str(entry.get("footprintText", ""))
		var is_cur: bool = entry == _selected
		var btn: Button = WorkbenchStyle.button(title, func() -> void:
			_selected = entry
			_sub_tab = 0
			_render_list()
		)
		btn.alignment = HORIZONTAL_ALIGNMENT_LEFT
		btn.tooltip_text = title + "   /   " + fp
		btn.custom_minimum_size.y = 88
		btn.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		if is_cur:
			btn.add_theme_stylebox_override("normal", WorkbenchStyle.tactical_card(WorkbenchStyle.ACCENT, Color("#242C18", 0.96), 12))
			btn.add_theme_color_override("font_color", WorkbenchStyle.ACCENT)
		_list_box.add_child(btn)
	_render_detail()
	UiMotion.stagger_children(_actions)

func _update_preview() -> void:
	if not is_instance_valid(_preview_board):
		return
	var lay_raw: Variant = _selected.get("layout")
	if lay_raw is Dictionary:
		_preview_board.definitions = _definitions
		_preview_board.items_map = _items
		_preview_board.recipes_map = _recipes
		_preview_board.layout = lay_raw as Dictionary
		call_deferred("_fit_preview")
	else:
		_preview_board.layout = {}
		_preview_board.queue_redraw()

func _fit_preview() -> void:
	if is_instance_valid(_preview_board):
		_preview_board.fit()

func _render_detail() -> void:
	for i: int in range(_sub_btns.size()):
		WorkbenchStyle.apply_tab_style(_sub_btns[i], i == _sub_tab)
	WorkbenchStyle.clear(_actions)
	if _selected.is_empty():
		_title_lbl.text = "暂无可展示方案"
		_meta_lbl.text = ""
		_detail_text.text = ""
		return
	var title: String = str(_selected.get("title", ""))
	_title_lbl.text = title
	_meta_lbl.text = "%s     /     %s" % [str(_selected.get("footprintText", "")), str(_selected.get("rateText", ""))]
	_update_preview()
	match _sub_tab:
		0:
			_detail_text.text = "%s\n%s" % [str(_selected.get("subtitle", "")), str(_selected.get("principle", ""))]
		1:
			_detail_text.text = "机制：%s\n观察要点：%s" % [str(_selected.get("howItWorks", "")), str(_selected.get("whatToObserve", ""))]
		_:
			_detail_text.text = "实战用途：%s\n注意事项：%s" % [str(_selected.get("useCases", "")), str(_selected.get("risks", ""))]

	var layout_raw: Variant = _selected.get("layout")
	if layout_raw is Dictionary:
		var lay: Dictionary = (layout_raw as Dictionary).duplicate(true)
		_actions.add_child(WorkbenchStyle.secondary_button("载入画布", func() -> void:
			dismissed.emit()
			load_preset.emit(lay, title, 0.0)
		))
		_actions.add_child(WorkbenchStyle.primary_button("▶ 10× 实时演示", func() -> void:
			dismissed.emit()
			load_preset.emit(lay, title, 10.0)
		))
		_actions.add_child(WorkbenchStyle.secondary_button("100× 极限验证", func() -> void:
			dismissed.emit()
			load_preset.emit(lay, title, 100.0)
		))
		_actions.add_child(WorkbenchStyle.ghost_button("蓝图编辑 →", func() -> void:
			dismissed.emit()
			edit_in_blueprint.emit(lay)
		))
