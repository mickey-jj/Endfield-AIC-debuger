class_name SettingsPage
extends PanelContainer
## 独立设置页面（严格 >= 30 号字，拆分为「界面布局与动效」与「摆放与仿真」两页）。

signal dismissed
signal settings_changed(cfg: Dictionary)

## 未收到外部配置时的默认仿真秒数（dense 逐拍推进，30 分钟），与 workbench.gd 保持一致。
const DEFAULT_SECONDS: int = 1800

var _cfg: Dictionary = {
	"bottom_build_bar": true,
	"blueprint_mode": false,
	"show_labels": true,
	"show_icons": true,
	"show_power_aura": true,
	"enable_animations": true,
	"show_splash": true,
	"allow_draft_placement": false,
	"seconds": DEFAULT_SECONDS,
	"order": "VerifyBoth",
}

var _tab: int = 0
var _body: VBoxContainer
var _tab_buttons: Array[Button] = []

func _ready() -> void:
	custom_minimum_size = Vector2(1160, 800)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 24))
	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 14)
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	top.add_child(WorkbenchStyle.heading("系统设置", WorkbenchStyle.FONT_HERO))
	top.add_child(WorkbenchStyle.spacer())
	top.add_child(WorkbenchStyle.ghost_button("关闭", dismissed.emit))

	var tabs: HBoxContainer = HBoxContainer.new()
	root.add_child(tabs)
	for pair: Array in [[0, "界面与动效"], [1, "搭建与仿真"]]:
		var idx: int = pair[0] as int
		var btn: Button = WorkbenchStyle.button(str(pair[1]), func() -> void:
			_tab = idx
			_render()
		)
		tabs.add_child(btn)
		_tab_buttons.append(btn)

	root.add_child(HSeparator.new())
	_body = VBoxContainer.new()
	_body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_body.add_theme_constant_override("separation", 10)
	root.add_child(_body)
	_render()

func open_with(current: Dictionary) -> void:
	_cfg = current.duplicate(true)
	if is_instance_valid(_body):
		_render()

func _render() -> void:
	WorkbenchStyle.clear(_body)
	for i: int in range(_tab_buttons.size()):
		WorkbenchStyle.apply_tab_style(_tab_buttons[i], i == _tab)

	if _tab == 0:
		_add_toggle("底部建造栏（关闭后移至左侧）", "bottom_build_bar")
		_add_toggle("极简蓝图线框外观（关闭为实体占模）", "blueprint_mode")
		_add_toggle("显示设备中文名称与运行状态灯", "show_labels")
		_add_toggle("显示设备与物流产物图标", "show_icons")
		_add_toggle("显示供电桩覆盖范围", "show_power_aura")
		_add_toggle("界面动效与扫描提示", "enable_animations")
	else:
		_add_toggle("草稿摆放：报错仍可放置，运行前查合规", "allow_draft_placement")
		var sec_card: PanelContainer = PanelContainer.new()
		sec_card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.PIPE, WorkbenchStyle.CARD, 12))
		var sec_row: HBoxContainer = HBoxContainer.new()
		sec_card.add_child(sec_row)
		sec_row.add_child(WorkbenchStyle.label("时长"))
		sec_row.add_child(WorkbenchStyle.spacer())
		for s: int in [30, 60, 120, 300, 86400, 259200, 604800]:
			var sb: Button = WorkbenchStyle.button(LayoutData.duration(s), func() -> void:
				_cfg["seconds"] = s
				_emit()
				_render()
			)
			WorkbenchStyle.apply_segment_style(sb, (_cfg.get("seconds", DEFAULT_SECONDS) as int) == s)
			sec_row.add_child(sb)
		_body.add_child(sec_card)
		var custom := HBoxContainer.new()
		custom.add_child(WorkbenchStyle.label("自定义秒数"))
		var seconds := SpinBox.new()
		seconds.name = "CustomSeconds"
		seconds.min_value = 1
		seconds.max_value = 2147483647
		seconds.value = (_cfg.get("seconds", DEFAULT_SECONDS) as int)
		seconds.get_line_edit().add_theme_font_size_override("font_size", 30)
		seconds.get_line_edit().select_all_on_focus = true
		seconds.custom_minimum_size.x = 280
		custom.add_child(seconds)
		var duration := WorkbenchStyle.label(LayoutData.duration(int(seconds.value)))
		seconds.value_changed.connect(func(value: float) -> void:
			_cfg["seconds"] = int(value)
			duration.text = LayoutData.duration(int(value))
			for child: Node in sec_row.get_children():
				if child is Button:
					WorkbenchStyle.apply_segment_style(child as Button, (child as Button).text == duration.text)
			_emit()
		)
		custom.add_child(duration)
		_body.add_child(custom)
		_body.add_child(WorkbenchStyle.note("每 0.5 秒结算一次。长时仿真按时间间隔记录曲线，播放倍率仅影响回看。"))

		var ord_card: PanelContainer = PanelContainer.new()
		ord_card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.PIPE, WorkbenchStyle.CARD, 12))
		var ord_row: HBoxContainer = HBoxContainer.new()
		ord_card.add_child(ord_row)
		ord_row.add_child(WorkbenchStyle.label("同刻结算策略"))
		ord_row.add_child(WorkbenchStyle.spacer())
		for pair: Array in [["VerifyBoth", "双相序对照"], ["DrainFirst", "排出优先"], ["CommitFirst", "生产优先"]]:
			var code: String = str(pair[0])
			var ob: Button = WorkbenchStyle.button(str(pair[1]), func() -> void:
				_cfg["order"] = code
				_emit()
				_render()
			)
			WorkbenchStyle.apply_segment_style(ob, str(_cfg.get("order", "VerifyBoth")) == code)
			ord_row.add_child(ob)
		_body.add_child(ord_card)

	UiMotion.stagger_children(_body)

func _add_toggle(title: String, key: String) -> void:
	var card: PanelContainer = PanelContainer.new()
	card.add_theme_stylebox_override("panel", WorkbenchStyle.box(WorkbenchStyle.CARD, WorkbenchStyle.STROKE, 10, 8))
	var chk: CheckButton = CheckButton.new()
	chk.focus_mode = Control.FOCUS_NONE
	chk.text = title
	chk.button_pressed = _cfg.get(key, true) as bool
	chk.toggled.connect(func(v: bool) -> void:
		_cfg[key] = v
		_emit()
	)
	card.add_child(chk)
	_body.add_child(card)

func _emit() -> void:
	settings_changed.emit(_cfg.duplicate(true))
