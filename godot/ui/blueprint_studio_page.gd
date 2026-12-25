class_name BlueprintStudioPage
extends PanelContainer
## 独立蓝图编辑器页面（严格 >= 30 号字，拥有完全隔离的 FactoryCanvas 与独立 JSON 交换页）。

signal dismissed
signal deploy_to_main(layout: Dictionary)
signal save_to_shelf(layout: Dictionary)

var _board: FactoryCanvas
var _layout: Dictionary = {}
var _definitions: Dictionary = {}
var _items: Dictionary = {}
var _recipes: Dictionary = {}
var _name_edit: LineEdit
var _json_page: PanelContainer
var _json_edit: TextEdit
var _status: Label
var _place_def: String = ""
var _serial: int = 1

func _ready() -> void:
	custom_minimum_size = Vector2(1660, 920)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.PIPE, 20))
	var root: VBoxContainer = VBoxContainer.new()
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	top.add_child(WorkbenchStyle.heading("独立蓝图编辑器"))
	_name_edit = LineEdit.new()
	_name_edit.custom_minimum_size = Vector2(360, 0)
	_name_edit.placeholder_text = "输入蓝图名称"
	top.add_child(_name_edit)
	top.add_child(WorkbenchStyle.spacer())
	var deploy_btn: Button = WorkbenchStyle.primary_button("部署到主图", func() -> void:
		_sync_name()
		dismissed.emit()
		deploy_to_main.emit(_layout.duplicate(true))
	)
	top.add_child(deploy_btn)
	top.add_child(WorkbenchStyle.ghost_button("关闭 ✕", dismissed.emit))

	var bar: HBoxContainer = HBoxContainer.new()
	root.add_child(bar)
	for pair: Array in [
		["选择", ""],
		["精炼炉", "furnance_1"],
		["粉碎机", "grinder_1"],
		["反应池", "mix_pool_1"],
		["分流器", "log_splitter"],
		["取货口", "unloader_1"],
		["储存箱", "storager_1"],
	]:
		var did: String = str(pair[1])
		var btn: Button = WorkbenchStyle.button(str(pair[0]), func() -> void:
			_place_def = did
			_status.text = "点击画布放置：%s（右键取消）" % str(pair[0]) if not did.is_empty() else "选择模式：点击设备可查看，右键取消"
		)
		if not did.is_empty():
			btn.icon = GameAssets.device_icon(did)
			btn.expand_icon = true
			btn.custom_minimum_size = Vector2(158, 56)
		bar.add_child(btn)
	bar.add_child(WorkbenchStyle.spacer())
	bar.add_child(WorkbenchStyle.button("新建", _new_blank))
	bar.add_child(WorkbenchStyle.button("JSON", _toggle_json))
	bar.add_child(WorkbenchStyle.button("保存至库", func() -> void:
		_sync_name()
		save_to_shelf.emit(_layout.duplicate(true))
		_status.text = "✓ 已保存「%s」至蓝图库" % str(_layout.get("name", ""))
	))

	var host: Control = Control.new()
	host.size_flags_vertical = Control.SIZE_EXPAND_FILL
	host.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	host.clip_contents = true
	root.add_child(host)

	_board = FactoryCanvas.new()
	_board.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_board.clicked.connect(_on_click)
	_board.canceled.connect(func() -> void:
		_place_def = ""
		_status.text = "已取消放置"
	)
	host.add_child(_board)

	# 独立 JSON 交换浮页（拆分页面，避免挤占画布）
	_json_page = PanelContainer.new()
	_json_page.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_json_page.add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 20))
	_json_page.hide()
	host.add_child(_json_page)
	var jcol: VBoxContainer = VBoxContainer.new()
	_json_page.add_child(jcol)
	var jtop: HBoxContainer = HBoxContainer.new()
	jtop.add_child(WorkbenchStyle.heading("蓝图 JSON 导入 / 导出"))
	jtop.add_child(WorkbenchStyle.spacer())
	jtop.add_child(WorkbenchStyle.button("从 JSON 载入", _import_json))
	jtop.add_child(WorkbenchStyle.button("返回画布", func() -> void: _json_page.hide()))
	jcol.add_child(jtop)
	_json_edit = TextEdit.new()
	_json_edit.size_flags_vertical = Control.SIZE_EXPAND_FILL
	jcol.add_child(_json_edit)

	_status = WorkbenchStyle.label("独立隔离画布：自由搭好模块后，可保存到库或一键部署到主产线。", WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED)
	root.add_child(_status)

func open_studio(layout: Dictionary, definitions: Dictionary, items: Dictionary, recipes: Dictionary) -> void:
	_definitions = definitions
	_items = items
	_recipes = recipes
	_layout = layout.duplicate(true)
	_board.definitions = definitions
	_board.items_map = items
	_board.recipes_map = recipes
	_board.layout = _layout
	_name_edit.text = str(_layout.get("name", "自定义模块蓝图"))
	_json_page.hide()
	_board.fit()
	_board.queue_redraw()

func _new_blank() -> void:
	_layout = {
		"schema": 1,
		"ruleVersion": "1.7.2@12286495-6",
		"name": "新建独立蓝图",
		"width": 24,
		"height": 16,
		"warehouses": {},
		"devices": [],
		"routes": [],
		"resourceNodes": [],
	}
	_name_edit.text = "新建独立蓝图"
	_board.layout = _layout
	_board.fit()
	_board.queue_redraw()
	_status.text = "已创建 24×16 空白独立蓝图"

func _on_click(cell: Vector2i, _cursor: Vector2) -> void:
	if _place_def.is_empty():
		var hit: String = _board.element_at(cell)
		_board.selection = [hit] if not hit.is_empty() else []
		_board.queue_redraw()
		return
	var dev: Dictionary = {
		"id": "bp-dev-%d" % _serial,
		"definition": _place_def,
		"at": {"x": cell.x, "y": cell.y},
		"rotation": 0,
		"enabled": true,
		"recipeIds": [],
		"bufferCapacity": 50,
		"inputStock": {},
		"outputStock": {},
		"powerOff": false,
		"activationRequired": false,
		"gate": null,
		"autoClear": true,
		"store": null,
		"portItems": {},
	}
	_serial += 1
	var devices: Array = _layout.get("devices", []) as Array
	devices.append(dev)
	_layout["devices"] = devices
	_board.layout = _layout
	_board.queue_redraw()

func _toggle_json() -> void:
	if _json_page.visible:
		_json_page.hide()
	else:
		_sync_name()
		_json_edit.text = JSON.stringify(_layout, "  ")
		_json_page.show()

func _import_json() -> void:
	var parsed: Variant = JSON.parse_string(_json_edit.text)
	if parsed is Dictionary:
		_layout = (parsed as Dictionary).duplicate(true)
		_name_edit.text = str(_layout.get("name", "导入蓝图"))
		_board.layout = _layout
		_json_page.hide()
		_board.fit()
		_board.queue_redraw()
		_status.text = "✓ 已成功从 JSON 载入蓝图"
	else:
		_status.text = "JSON 解析失败，请检查格式"

func _sync_name() -> void:
	var clean: String = _name_edit.text.strip_edges()
	if not clean.is_empty():
		_layout["name"] = clean
