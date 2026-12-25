class_name BlueprintDrawer
extends PanelContainer

signal dismissed
signal open_layout(layout: Dictionary)
signal stamp_layout(layout: Dictionary)
signal save_current(label: String)
signal save_selected(label: String)
signal import_requested
signal export_requested
signal report_requested
signal new_layout_requested
signal studio_requested

var _rows: VBoxContainer
var _name: LineEdit
var _selection_save: Button
var _persist: Array[Dictionary] = []

func _ready() -> void:
	custom_minimum_size = Vector2(1450, 840)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 24))
	var column: VBoxContainer = VBoxContainer.new()
	column.add_theme_constant_override("separation", 12)
	add_child(column)
	var title: HBoxContainer = HBoxContainer.new()
	column.add_child(title)
	title.add_child(WorkbenchStyle.heading("蓝图库", WorkbenchStyle.FONT_HERO))
	title.add_child(WorkbenchStyle.spacer())
	title.add_child(WorkbenchStyle.primary_button("✦ 独立蓝图编辑器", func() -> void:
		dismissed.emit()
		studio_requested.emit()
	))
	title.add_child(WorkbenchStyle.ghost_button("关闭", dismissed.emit))
	var actions: HBoxContainer = HBoxContainer.new()
	column.add_child(actions)
	actions.add_child(WorkbenchStyle.secondary_button("新建空白", new_layout_requested.emit))
	actions.add_child(WorkbenchStyle.secondary_button("导入 JSON", import_requested.emit))
	actions.add_child(WorkbenchStyle.secondary_button("导出布局", export_requested.emit))
	actions.add_child(WorkbenchStyle.secondary_button("导出报告", report_requested.emit))
	var save_bar: HBoxContainer = HBoxContainer.new()
	column.add_child(save_bar)
	_name = LineEdit.new()
	_name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_name.max_length = 56
	_name.placeholder_text = "输入蓝图名称…"
	save_bar.add_child(_name)
	save_bar.add_child(WorkbenchStyle.secondary_button("保存当前布局", func() -> void: save_current.emit(_name.text)))
	_selection_save = WorkbenchStyle.secondary_button("保存框选选区", func() -> void: save_selected.emit(_name.text))
	save_bar.add_child(_selection_save)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	column.add_child(scroll)
	_rows = VBoxContainer.new()
	_rows.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_rows.add_theme_constant_override("separation", 10)
	scroll.add_child(_rows)

func display(examples: Array[Dictionary], can_save_selection: bool, focus: bool) -> void:
	WorkbenchStyle.clear(_rows)
	_selection_save.disabled = not can_save_selection
	_persist = BlueprintShelf.entries()
	for fixture: Dictionary in examples:
		_entry(fixture, WorkbenchStyle.PIPE)
	for record: Dictionary in _persist:
		_entry(record.get("layout", {}) as Dictionary, WorkbenchStyle.ACCENT)
	UiMotion.stagger_children(_rows, 0.03)
	if focus:
		_name.grab_focus()
		_name.select_all()

func _entry(layout: Dictionary, stripe: Color) -> void:
	var card: PanelContainer = PanelContainer.new()
	card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(stripe, WorkbenchStyle.CARD, 12))
	_rows.add_child(card)
	var row: HBoxContainer = HBoxContainer.new()
	card.add_child(row)
	var title: Label = WorkbenchStyle.label(layout.get("name", "蓝图") as String, WorkbenchStyle.FONT_BODY)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	row.add_child(title)
	var count: int = LayoutData.records(layout.get("devices", [])).size()
	row.add_child(WorkbenchStyle.mono_label("%d 台" % count, WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED))
	row.add_child(WorkbenchStyle.secondary_button("模块摆放", stamp_layout.emit.bind(layout)))
	row.add_child(WorkbenchStyle.primary_button("打开此图", open_layout.emit.bind(layout)))
