class_name BaseConfigPage
extends PanelContainer
## 基地尺寸、地区存取线和基地模板分三页展示：
## 支持切换项目预设规格（80×80 / 70×70 / 65×65 / 50×50 / 40×40）、自由微调宽×高（20–120）与外环存取线四边开关。

signal dismissed
signal apply_base_config(base_name: String, width: int, height: int, outer_ring: int, bus_edges: Dictionary)
signal add_base_from_template(template: Dictionary)
signal delete_current_base

var _tab: int = 0
var _tab_btns: Array[Button] = []
var _body: VBoxContainer
var _base_name: String = ""
var _width: int = 80
var _height: int = 80
var _outer_ring: int = 10
var _edges: Dictionary = {"north": true, "west": true, "south": false, "east": false}
var _templates: Array[Dictionary] = []
var _wuling: bool = false
var _can_delete: bool = false

func _ready() -> void:
	custom_minimum_size = Vector2(1320, 854)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 24))
	var root: VBoxContainer = VBoxContainer.new()
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	top.add_child(WorkbenchStyle.heading("基地尺寸与存取线",44))
	top.add_child(WorkbenchStyle.spacer())
	top.add_child(WorkbenchStyle.button("关闭", dismissed.emit))

	var tabs: HBoxContainer = HBoxContainer.new()
	root.add_child(tabs)
	for pair: Array in [[0, "1. 基建框尺寸"], [1, "2. 仓库存取线"], [2, "3. 新增分基地"]]:
		var idx: int = pair[0] as int
		var btn: Button = WorkbenchStyle.button(str(pair[1]), func() -> void:
			_tab = idx
			_render()
		)
		tabs.add_child(btn)
		_tab_btns.append(btn)

	root.add_child(HSeparator.new())
	_body = VBoxContainer.new()
	_body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_body.add_theme_constant_override("separation", 16)
	root.add_child(_body)
	_render()

func open_for(base_name: String, layout: Dictionary, templates: Array[Dictionary], can_delete: bool) -> void:
	_base_name = base_name
	_wuling = layout.get("region") == "wuling"
	_width = clampi(layout.get("width", 80) as int, 20, 120)
	_height = clampi(layout.get("height", 80) as int, 20, 120)
	_outer_ring = clampi(layout.get("outerRing", 10) as int, 4, 24)
	_edges = {"north": false, "west": false, "south": false, "east": false}
	for seg: Dictionary in LayoutData.records(layout.get("busSegments", [])):
		if str(seg.get("kind", "")) == "segment":
			var e: String = str(seg.get("edge", ""))
			if _edges.has(e):
				_edges[e] = true
	_templates = templates
	_can_delete = can_delete
	_tab = 0
	if is_instance_valid(_body):
		_render()

func _render() -> void:
	if not is_instance_valid(_body):
		return
	for i: int in range(_tab_btns.size()):
		_tab_btns[i].add_theme_color_override("font_color", WorkbenchStyle.ACCENT if i == _tab else WorkbenchStyle.MUTED)
	WorkbenchStyle.clear(_body)

	if _tab == 0:
		var name_row: HBoxContainer = HBoxContainer.new()
		name_row.add_child(WorkbenchStyle.label("基地名称"))
		var ne: LineEdit = LineEdit.new()
		ne.text = _base_name
		ne.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		ne.text_changed.connect(func(v: String) -> void: _base_name = v)
		name_row.add_child(ne)
		_body.add_child(name_row)

		_body.add_child(WorkbenchStyle.label("武陵 · 厂内存取线" if _wuling else "四号谷地 · 外环存取线", WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED))
		var presets: HBoxContainer = HBoxContainer.new()
		for spec: Array in [["武陵城 80×80", 80, 80, 10], ["谷地核心 70×70", 70, 70, 5], ["旧水坝 65×65", 65, 65, 10], ["天王坪 50×50", 50, 50, 10], ["谷地分基 40×40", 40, 40, 5]]:
			if _wuling != (spec[3] == 10):
				continue
			var pw: int = spec[1] as int
			var ph: int = spec[2] as int
			var pr: int = spec[3] as int
			presets.add_child(WorkbenchStyle.button(str(spec[0]), func() -> void:
				_width = pw
				_height = ph
				_outer_ring = pr
				_render()
			))
		_body.add_child(presets)

		_body.add_child(_dim_row("宽度（格）", _width, func(v: int) -> void: _width = clampi(v, 20, 120); _render()))
		_body.add_child(_dim_row("高度（格）", _height, func(v: int) -> void: _height = clampi(v, 20, 120); _render()))

		var foot: HBoxContainer = HBoxContainer.new()
		if _can_delete:
			var del_btn: Button = WorkbenchStyle.button("删除当前基地", func() -> void:
				dismissed.emit()
				delete_current_base.emit()
			)
			del_btn.add_theme_color_override("font_color", WorkbenchStyle.ALERT)
			foot.add_child(del_btn)
		foot.add_child(WorkbenchStyle.spacer())
		foot.add_child(WorkbenchStyle.primary_button("应用新尺寸 (%d×%d)" % [_width, _height], func() -> void:
			dismissed.emit()
			apply_base_config.emit(_base_name.strip_edges(), _width, _height, _outer_ring, _edges.duplicate(true))
		))
		_body.add_child(foot)

	elif _tab == 1 and _wuling:
		_body.add_child(WorkbenchStyle.heading("武陵  /  厂内存取线"))
		for step: String in [
			"1    打开制造目录（Z），在「仓储存取」中选择源桩。",
			"2    放置 4×4 源桩，4×8 基段共边一格即可。按 R 旋转。",
			"3    存取口背面与已接通的基段贴合至少一格，传送带朝外。",
			"4    运行仿真，检查断开的基段或悬空的存取口。"
		]:
			_body.add_child(WorkbenchStyle.note(step))
	elif _tab == 1:
		_body.add_child(WorkbenchStyle.note("外环仓库存取线沿基地边界外侧连续铺设；仓库取货口与存货口背面须与有效基段贴合至少一格。", WorkbenchStyle.MUTED))
		for pair: Array in [
			["north", "北缘外环存取线（上方边界 y = -4）"],
			["west", "西缘外环存取线（左侧边界 x = -4）"],
			["south", "南缘外环存取线（下方边界）"],
			["east", "东缘外环存取线（右侧边界）"],
		]:
			var key: String = str(pair[0])
			var chk: CheckButton = CheckButton.new()
			chk.focus_mode = Control.FOCUS_NONE
			chk.text = str(pair[1])
			chk.button_pressed = _edges.get(key, false) as bool
			chk.toggled.connect(func(v: bool) -> void: _edges[key] = v)
			_body.add_child(chk)
		var foot2: HBoxContainer = HBoxContainer.new()
		foot2.add_child(WorkbenchStyle.spacer())
		foot2.add_child(WorkbenchStyle.primary_button("应用外环存取线", func() -> void:
			dismissed.emit()
			apply_base_config.emit(_base_name.strip_edges(), _width, _height, _outer_ring, _edges.duplicate(true))
		))
		_body.add_child(foot2)

	else:
		_body.add_child(WorkbenchStyle.note("同区基地共用仓库。要添加其他地区的基地，先在主界面切换地区。", WorkbenchStyle.MUTED))
		var scroll: ScrollContainer = ScrollContainer.new()
		scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
		_body.add_child(scroll)
		var list: VBoxContainer = VBoxContainer.new()
		list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		scroll.add_child(list)
		for tpl: Dictionary in _templates:
			if _wuling != (tpl.get("region") == "wuling"):
				continue
			var row: HBoxContainer = HBoxContainer.new()
			var rgn: String = "武陵" if str(tpl.get("region", "")) == "wuling" else "四号谷地"
			var title: Label = WorkbenchStyle.label("[%s] %s  (%d×%d)" % [rgn, str(tpl.get("name", "")), tpl.get("width", 50) as int, tpl.get("height", 50) as int])
			title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			row.add_child(title)
			row.add_child(WorkbenchStyle.primary_button("添加此基地", func() -> void:
				dismissed.emit()
				add_base_from_template.emit(tpl.duplicate(true))
			))
			list.add_child(row)

	UiMotion.stagger_children(_body)

func _dim_row(caption: String, current: int, on_set: Callable) -> HBoxContainer:
	var row: HBoxContainer = HBoxContainer.new()
	row.add_child(WorkbenchStyle.label("%s：%d" % [caption, current]))
	row.add_child(WorkbenchStyle.spacer())
	for delta: int in [-10, -2, 2, 10]:
		var sign_txt: String = "+%d" % delta if delta > 0 else str(delta)
		row.add_child(WorkbenchStyle.button(sign_txt, func() -> void: on_set.call(current + delta)))
	return row
