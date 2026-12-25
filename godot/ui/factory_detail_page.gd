class_name FactoryDetailPage
extends PanelContainer
## 设备端口示意、初始条件及配方与库存明细。
const Profile = preload("res://ui/device_profile.gd")

signal edit_vent(id: String)
signal dismissed
signal field_updated(device_id: String, key: String, value: Variant, refresh_panel: bool)
signal rotate_requested
signal move_requested
signal stow_requested
signal copy_requested

## 左侧可拖拽物品格（支持原生 Godot Drag & Drop）
class DragItemTile extends PanelContainer:
	signal picked(item_id: String)

	var item_id: String = ""
	var item_name: String = ""
	var item_tex: Texture2D = null
	var is_fluid: bool = false
	var quantity_provider: Callable = Callable()
	var _selected: bool = false
	var _bar_color: Color = Color("#4CC8DF")

	func setup(iid: String, iname: String, fluid: bool, qty_fn: Callable) -> void:
		item_id = iid
		item_name = iname
		is_fluid = fluid
		quantity_provider = qty_fn
		item_tex = GameAssets.item_icon(iid)
		_bar_color = WorkbenchStyle.PIPE if fluid else _rarity_tint(iid)
		custom_minimum_size = Vector2(212, 92)
		size_flags_horizontal = Control.SIZE_EXPAND_FILL
		tooltip_text = "%s（拖动至右侧工厂槽位投入，或点击选中）" % iname
		mouse_default_cursor_shape = Control.CURSOR_DRAG
		_apply_frame(false)

		var col := HBoxContainer.new()
		col.alignment = BoxContainer.ALIGNMENT_CENTER
		col.add_theme_constant_override("separation", 4)
		col.mouse_filter = Control.MOUSE_FILTER_IGNORE
		add_child(col)

		var icon: TextureRect = TextureRect.new()
		icon.texture = item_tex
		icon.custom_minimum_size = Vector2(50, 50)
		icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
		col.add_child(icon)

		var lbl: Label = WorkbenchStyle.note(iname)
		lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		lbl.max_lines_visible = 2
		lbl.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		lbl.mouse_filter = Control.MOUSE_FILTER_IGNORE
		col.add_child(lbl)

	func set_selected(sel: bool) -> void:
		_selected = sel
		_apply_frame(sel)

	func _apply_frame(sel: bool) -> void:
		var sb: ChamferStyleBox = WorkbenchStyle.box(
			Color("#232C35", 0.96) if sel else Color("#151B22", 0.94),
			WorkbenchStyle.ACCENT if sel else WorkbenchStyle.STROKE_BRIGHT,
			6,
			0
		)
		sb.cut_br = 8.0
		sb.border_width = 2.2 if sel else 1.4
		sb.bottom_bar_width = 4.0
		sb.bottom_bar_color = WorkbenchStyle.ACCENT if sel else _bar_color
		add_theme_stylebox_override("panel", sb)

	func _gui_input(event: InputEvent) -> void:
		if event is InputEventMouseButton:
			var mb: InputEventMouseButton = event as InputEventMouseButton
			if mb.pressed and mb.button_index == MOUSE_BUTTON_LEFT:
				picked.emit(item_id)

	func _get_drag_data(_at_position: Vector2) -> Variant:
		picked.emit(item_id)
		var qty: int = 50
		if quantity_provider.is_valid():
			qty = quantity_provider.call() as int
		var preview: PanelContainer = PanelContainer.new()
		var psb: ChamferStyleBox = WorkbenchStyle.box(Color("#121820", 0.94), WorkbenchStyle.ACCENT, 8, 8)
		psb.border_width = 2.0
		preview.add_theme_stylebox_override("panel", psb)
		var row: HBoxContainer = HBoxContainer.new()
		row.add_theme_constant_override("separation", 8)
		preview.add_child(row)
		if item_tex != null:
			var tr: TextureRect = TextureRect.new()
			tr.texture = item_tex
			tr.custom_minimum_size = Vector2(52, 52)
			tr.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
			tr.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
			row.add_child(tr)
		row.add_child(WorkbenchStyle.mono_label("×%d" % qty, WorkbenchStyle.FONT_TITLE, WorkbenchStyle.ACCENT))
		set_drag_preview(preview)
		return {"item_id": item_id, "quantity": qty, "is_fluid": is_fluid}

	static func _rarity_tint(iid: String) -> Color:
		if "xiranite" in iid or "crystal" in iid:
			return Color("#B97AFF")
		if "battery" in iid or "component" in iid or "steel" in iid:
			return Color("#E8A440")
		if "plant" in iid or "seed" in iid or "moss" in iid:
			return Color("#48D17B")
		return Color("#5AA9E6")


class FactoryBlueprintStage extends Control:
	signal item_dropped(item_id: String, quantity: int, slot_hint: String)
	var device: Dictionary = {}
	var definition: Dictionary = {}
	var fluid_mode := false
	var accept_items := true
	var _drag_hover: bool = false
	var _drop_flash: float = 0.0
	var _progress := -1.0

	func _ready() -> void:
		size_flags_horizontal = Control.SIZE_EXPAND_FILL
		size_flags_vertical = Control.SIZE_EXPAND_FILL
		custom_minimum_size = Vector2(540, 420)
		clip_contents = true

	func _process(delta: float) -> void:
		if not is_visible_in_tree():
			return
		if not UiMotion.is_instant() and _drop_flash > 0:
			if _drop_flash > 0.0:
				_drop_flash = maxf(0.0, _drop_flash - delta * 2.5)
			queue_redraw()
		elif _drop_flash > 0.0:
			_drop_flash = 0.0
			queue_redraw()

	func _can_drop_data(_at_position: Vector2, data: Variant) -> bool:
		var ok: bool = accept_items and data is Dictionary and (data as Dictionary).has("item_id")
		if ok != _drag_hover:
			_drag_hover = ok
			queue_redraw()
		return ok

	func _notification(what: int) -> void:
		if what == NOTIFICATION_DRAG_END and _drag_hover:
			_drag_hover = false
			queue_redraw()

	func _drop_data(_at_position: Vector2, data: Variant) -> void:
		_drag_hover = false
		if not data is Dictionary:
			return
		var d: Dictionary = data as Dictionary
		var iid: String = str(d.get("item_id", ""))
		var qty: int = maxi(1, d.get("quantity", 50) as int)
		if iid.is_empty():
			return
		_drop_flash = 1.0
		UiSfx.play("place")
		var hint: String = "fluid" if (d.get("is_fluid", false) as bool) else "solid"
		item_dropped.emit(iid, qty, hint)
		queue_redraw()

	func _draw() -> void:
		var w: float = size.x
		var h: float = size.y
		if w < 100.0 or h < 100.0:
			return

		# 背景暗色精密网格 + 拖拽投放提示高光边框
		_draw_blueprint_grid(w, h)

		var bounds := BoardGeometry.device_rect(device, definition)
		var span := Vector2(bounds.size)
		var unit := minf((w-160.0)/span.x, (h-232.0)/span.y)
		var frame := Rect2((size-span*unit)*0.5, span*unit)
		draw_rect(frame, Color("#18242D"))
		draw_rect(frame, WorkbenchStyle.STROKE_BRIGHT, false, 2)
		var id := str(device.get("definition",""))
		var tex := GameAssets.building_sprite(id)
		var sprite := tex != null
		if not sprite:
			tex = GameAssets.device_icon(id)
		var gate: bool = definition.get("role") == "Gate"
		if gate:
			var ink := WorkbenchStyle.PIPE if id.contains("pipe") else WorkbenchStyle.ACCENT
			draw_set_transform(frame.get_center(),(device.get("rotation",0) as float)*PI*0.5)
			draw_circle(Vector2.ZERO,115,ink,false,4,true)
			for x: int in [-46,0,46]:
				draw_line(Vector2(x,-61),Vector2(x,61),WorkbenchStyle.TEXT,6,true)
				draw_circle(Vector2(x,32 if x == 0 else -24),14,ink)
			draw_set_transform(Vector2.ZERO)
		elif tex == null:
			var center := frame.get_center()
			for side: int in [-1,1]:
				draw_line(center+Vector2(18*side,-100),center+Vector2(64*side,108),WorkbenchStyle.TEXT,6,true)
				for y: int in [-72,-12,48]:
					draw_line(center+Vector2(0,y),center+Vector2(85*side,y),WorkbenchStyle.TEXT,5,true)
					draw_circle(center+Vector2(85*side,y),9,WorkbenchStyle.ACCENT)
				draw_line(center+Vector2(-40*side,-12),center+Vector2(52*side,48),WorkbenchStyle.PIPE,4,true)
				draw_line(center+Vector2(52*side,48),center+Vector2(-64*side,108),WorkbenchStyle.PIPE,4,true)
		if tex != null and not gate:
			var angle := (device.get("rotation",0) as float)*PI*0.5 if sprite else 0.0
			var base := Vector2(tex.get_size())
			var rotated := base.rotated(angle).abs()
			var extent := base * minf(frame.size.x/rotated.x, frame.size.y/rotated.y)
			if not sprite:
				extent *= minf(1.0,150.0/maxf(extent.x,extent.y))
			draw_set_transform(frame.get_center(),angle)
			draw_texture_rect(tex,Rect2(-extent*0.5,extent),false)
			draw_set_transform(Vector2.ZERO)
		for port: Dictionary in BoardGeometry.ports(device, definition):
			var pipe: bool = port.get("medium") == "Pipe"
			var tint: Color = WorkbenchStyle.PIPE if pipe else WorkbenchStyle.BELT
			if fluid_mode and not pipe:
				tint = WorkbenchStyle.BRACKET
			var p := frame.position+(BoardGeometry.point_for(port)-Vector2(bounds.position))*unit
			var step := Vector2(port.step as Vector2i)
			var forward: bool = port.direction == "Output"
			var travel := step if forward else -step
			var side := step.orthogonal()
			var head := p + step*34
			draw_line(p, p+step*54, Color(tint,0.5), 3,true)
			draw_circle(p,8,Color("#101519"))
			draw_circle(p,8,tint,false,3,true)

			draw_polyline([head-travel*6-side*7,head+travel*4,head-travel*6+side*7], tint,3,true)
		var title := "%s   /   %d × %d 格" % [Profile.family(definition),bounds.size.x,bounds.size.y]
		_draw_centered_text(Vector2(w/2,48),"松开以添加初始物料" if _drag_hover else title,30,WorkbenchStyle.TEXT)
		var has_belt := false
		var has_pipe := false
		for p: Dictionary in LayoutData.records(definition.get("ports",[])):
			if p.get("medium") == "Pipe":
				has_pipe = true
			else:
				has_belt = true
		if has_belt:
			_draw_centered_text(Vector2(w/2-(90 if has_pipe else 0),h-28),"● 传送带",30,WorkbenchStyle.MUTED if fluid_mode else WorkbenchStyle.BELT)
		if has_pipe:
			_draw_centered_text(Vector2(w/2+(90 if has_belt else 0),h-28),"● 管道",30,WorkbenchStyle.PIPE)
		if not has_pipe and not has_belt:
			_draw_centered_text(Vector2(w/2,h-28),"无物流端口",30,WorkbenchStyle.MUTED)

		if _progress >= 0:
			draw_rect(Rect2(0,h-8,w,8),WorkbenchStyle.STROKE)
			draw_rect(Rect2(0,h-8,w*_progress,8),WorkbenchStyle.ACCENT)
		if _drag_hover or _drop_flash > 0.01:
			var hl_a: float = 0.85 if _drag_hover else _drop_flash * 0.9
			draw_rect(Rect2(6.0, 6.0, w - 12.0, h - 12.0), Color(WorkbenchStyle.ACCENT, hl_a * 0.12), true)
			draw_rect(Rect2(6.0, 6.0, w - 12.0, h - 12.0), Color(WorkbenchStyle.ACCENT, hl_a), false, 3.0)

	func _draw_blueprint_grid(w: float, h: float) -> void:
		var step: float = 48.0
		var gx: float = fmod(w * 0.5, step)
		while gx < w:
			draw_line(Vector2(gx, 0.0), Vector2(gx, h), Color(1.0, 1.0, 1.0, 0.03), 1.0)
			gx += step
		var gy: float = fmod(h * 0.5, step)
		while gy < h:
			draw_line(Vector2(0.0, gy), Vector2(w, gy), Color(1.0, 1.0, 1.0, 0.03), 1.0)
			gy += step

	func _draw_centered_text(pos: Vector2, txt: String, fsize: int, col: Color) -> void:
		var font: Font = WorkbenchStyle.sans_font()
		var sz: int = maxi(fsize, WorkbenchStyle.FONT_MIN)
		var width: float = font.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, sz).x
		draw_string(font, Vector2(pos.x - width * 0.5, pos.y), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, sz, col)


var _device: Dictionary = {}
var _definition: Dictionary = {}
var _recipes: Array[Dictionary] = []
var _snapshot: Dictionary = {}
var _items: Dictionary = {}
var _layout: Dictionary = {}
var _definitions: Dictionary = {}

var _reference := 0
var _all_recipes: Array[Dictionary] = []
var _section := 0
var _page := 0
var _query := ""
var _item_page := 0
var _item_counter: Label
var _item_prev: Button
var _item_next: Button
var _fluid_mode: bool = false

var _item_filter: int = 0 # 0=全部, 1=固体, 2=流体
var _selected_item_id: String = ""
var _qty: int = 50

# UI 节点引用
var _header_icon: TextureRect
var _header_title: Label
var _header_power: Label
var _btn_on: Button
var _btn_off: Button
var _mode_btn: Button
var _left_body: VBoxContainer
var _item_search: LineEdit
var _item_filter_btns: Array[Button] = []
var _item_grid: GridContainer
var _item_tiles: Array[DragItemTile] = []
var _qty_slider: HSlider
var _qty_value_lbl: Label
var _stage: FactoryBlueprintStage
var _right_side_col: VBoxContainer
var _recipe_bar: HBoxContainer
var _bottom_status_lbl: Label
var _bottom_status_bar: ColorRect

func _ready() -> void:
	custom_minimum_size = Vector2(1810, 994)
	var root_sb: ChamferStyleBox = WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 0)
	root_sb.bg_color = Color("#12171D")
	add_theme_stylebox_override("panel", root_sb)

	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 0)
	add_child(root)

	var top_bar: PanelContainer = PanelContainer.new()
	var top_sb: ChamferStyleBox = WorkbenchStyle.box(WorkbenchStyle.WELL, WorkbenchStyle.STROKE, 14, 0)
	top_sb.cut_tr = 16.0
	top_sb.bottom_bar_width = 2.0
	top_sb.bottom_bar_color = WorkbenchStyle.STROKE
	top_bar.add_theme_stylebox_override("panel", top_sb)
	root.add_child(top_bar)

	var top_row: HBoxContainer = HBoxContainer.new()
	top_row.add_theme_constant_override("separation", 16)
	top_bar.add_child(top_row)

	var icon_wrap: PanelContainer = PanelContainer.new()
	icon_wrap.add_theme_stylebox_override("panel", WorkbenchStyle.box(Color("#1A2128"), Color("#4B5560"), 4, 0))
	_header_icon = TextureRect.new()
	_header_icon.custom_minimum_size = Vector2(46, 46)
	_header_icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_header_icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	icon_wrap.add_child(_header_icon)
	top_row.add_child(icon_wrap)

	_header_title = WorkbenchStyle.heading("设施详情", WorkbenchStyle.FONT_HERO)
	top_row.add_child(_header_title)
	top_row.add_child(WorkbenchStyle.label("|", WorkbenchStyle.FONT_TITLE, Color("#8D98A4")))
	_header_power = WorkbenchStyle.mono_label("额定功率", WorkbenchStyle.FONT_BODY, WorkbenchStyle.PIPE)
	top_row.add_child(_header_power)
	top_row.add_child(WorkbenchStyle.spacer())

	var close_btn: Button = WorkbenchStyle.button("关闭", dismissed.emit)
	var csb: ChamferStyleBox = WorkbenchStyle.box(Color("#1A2128", 0.94), Color("#38434E"), 12, 0)
	csb.cut_br = 8.0
	close_btn.add_theme_stylebox_override("normal", csb)
	close_btn.add_theme_color_override("font_color", Color("#FFFFFF"))
	top_row.add_child(close_btn)

	# 2. 次级操作条：左上角 [开|关] + 中央 [移动|旋转|收纳] + 右上角 [模式切换]
	var sub_wrap: MarginContainer = MarginContainer.new()
	sub_wrap.add_theme_constant_override("margin_left", 22)
	sub_wrap.add_theme_constant_override("margin_right", 22)
	sub_wrap.add_theme_constant_override("margin_top", 12)
	sub_wrap.add_theme_constant_override("margin_bottom", 8)
	root.add_child(sub_wrap)

	var sub_row: HBoxContainer = HBoxContainer.new()
	sub_row.add_theme_constant_override("separation", 14)
	sub_wrap.add_child(sub_row)

	var sw_box: PanelContainer = PanelContainer.new()
	sw_box.add_theme_stylebox_override("panel", WorkbenchStyle.box(Color("#0D1217", 0.92), WorkbenchStyle.STROKE_BRIGHT, 4, 0))
	var sw_row: HBoxContainer = HBoxContainer.new()
	sw_row.add_theme_constant_override("separation", 4)
	sw_box.add_child(sw_row)
	_btn_on = WorkbenchStyle.button("开", _set_enabled.bind(true))
	_btn_off = WorkbenchStyle.button("关", _set_enabled.bind(false))
	sw_row.add_child(_btn_on)
	sw_row.add_child(_btn_off)
	sub_row.add_child(sw_box)

	sub_row.add_child(WorkbenchStyle.spacer())

	var act_box: PanelContainer = PanelContainer.new()
	act_box.add_theme_stylebox_override("panel", WorkbenchStyle.box(Color("#0E141A", 0.88), WorkbenchStyle.STROKE_BRIGHT, 6, 0))
	var act_row: HBoxContainer = HBoxContainer.new()
	act_row.add_theme_constant_override("separation", 8)
	act_box.add_child(act_row)
	act_row.add_child(WorkbenchStyle.ghost_button("移动", func() -> void:
		dismissed.emit()
		move_requested.emit()
	))
	act_row.add_child(WorkbenchStyle.ghost_button("旋转", rotate_requested.emit))
	act_row.add_child(WorkbenchStyle.ghost_button("复制", func() -> void:
		dismissed.emit()
		copy_requested.emit()
	))
	act_row.add_child(WorkbenchStyle.ghost_button("收纳", func() -> void:
		dismissed.emit()
		stow_requested.emit()
	))
	sub_row.add_child(act_box)

	sub_row.add_child(WorkbenchStyle.spacer())

	_mode_btn = WorkbenchStyle.secondary_button("流体模式", _toggle_fluid_mode)
	sub_row.add_child(_mode_btn)

	# 3. 主体双栏区：左侧（物品栏选择 + 数量滑条 / 或环境与阵列详情） + 右侧（实时动态工业蓝图舞台）
	var body_margin: MarginContainer = MarginContainer.new()
	body_margin.size_flags_vertical = Control.SIZE_EXPAND_FILL
	body_margin.add_theme_constant_override("margin_left", 22)
	body_margin.add_theme_constant_override("margin_right", 22)
	body_margin.add_theme_constant_override("margin_bottom", 12)
	root.add_child(body_margin)

	var main_split: HBoxContainer = HBoxContainer.new()
	main_split.size_flags_vertical = Control.SIZE_EXPAND_FILL
	main_split.add_theme_constant_override("separation", 18)
	body_margin.add_child(main_split)

	# 左侧面板容器（带清晰工业边框）
	var left_panel: PanelContainer = PanelContainer.new()
	left_panel.custom_minimum_size = Vector2(510, 0)
	left_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var lsb: ChamferStyleBox = WorkbenchStyle.hud_panel(Color("#0E141A", 0.94), 14, false, 10)
	lsb.border_width = 1.6
	left_panel.add_theme_stylebox_override("panel", lsb)
	main_split.add_child(left_panel)

	_left_body = VBoxContainer.new()
	_left_body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_left_body.add_theme_constant_override("separation", 6)
	left_panel.add_child(_left_body)

	# 右侧舞台 + 可选最右侧产物栏 + 底部配方与「全部收取」
	var right_col: VBoxContainer = VBoxContainer.new()
	right_col.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	right_col.size_flags_vertical = Control.SIZE_EXPAND_FILL
	right_col.add_theme_constant_override("separation", 12)
	main_split.add_child(right_col)

	var stage_row: HBoxContainer = HBoxContainer.new()
	stage_row.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	stage_row.size_flags_vertical = Control.SIZE_EXPAND_FILL
	stage_row.add_theme_constant_override("separation", 14)
	right_col.add_child(stage_row)

	var stage_frame: PanelContainer = PanelContainer.new()
	stage_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	stage_frame.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var sfsb: ChamferStyleBox = WorkbenchStyle.box(Color("#0A0F14", 0.86), WorkbenchStyle.STROKE_BRIGHT, 4, 10)
	sfsb.border_width = 1.6
	stage_frame.add_theme_stylebox_override("panel", sfsb)
	stage_row.add_child(stage_frame)

	_stage = FactoryBlueprintStage.new()
	_stage.item_dropped.connect(_on_stage_item_dropped)
	stage_frame.add_child(_stage)

	_right_side_col = VBoxContainer.new()
	_right_side_col.custom_minimum_size = Vector2(460, 0)
	_right_side_col.add_theme_constant_override("separation", 10)
	_right_side_col.hide()
	stage_row.add_child(_right_side_col)

	var rec_frame: PanelContainer = PanelContainer.new()
	var rfsb: ChamferStyleBox = WorkbenchStyle.box(Color("#121820", 0.94), WorkbenchStyle.STROKE_BRIGHT, 12, 8)
	rfsb.border_width = 1.5
	rec_frame.add_theme_stylebox_override("panel", rfsb)
	right_col.add_child(rec_frame)

	_recipe_bar = HBoxContainer.new()
	_recipe_bar.add_theme_constant_override("separation", 14)
	rec_frame.add_child(_recipe_bar)

	# 4. 底部终末地「>>> 生产中」状态光带
	var footer: PanelContainer = PanelContainer.new()
	var fsb: ChamferStyleBox = WorkbenchStyle.box(Color("#0D1217", 0.96), WorkbenchStyle.STROKE, 8, 0)
	footer.add_theme_stylebox_override("panel", fsb)
	root.add_child(footer)
	var fcol: VBoxContainer = VBoxContainer.new()
	fcol.add_theme_constant_override("separation", 4)
	footer.add_child(fcol)
	_bottom_status_lbl = WorkbenchStyle.label("▶▶▶  生产中", WorkbenchStyle.FONT_BODY, WorkbenchStyle.ACCENT)
	_bottom_status_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	fcol.add_child(_bottom_status_lbl)
	_bottom_status_bar = ColorRect.new()
	_bottom_status_bar.custom_minimum_size = Vector2(0, 4)
	_bottom_status_bar.color = WorkbenchStyle.ACCENT
	fcol.add_child(_bottom_status_bar)

func display(device: Dictionary, definition: Dictionary, recipes: Array[Dictionary],
		snapshot: Dictionary, items: Dictionary, layout: Dictionary, definitions: Dictionary) -> void:
	_device = device.duplicate(true)
	_selected_item_id = ""
	_item_filter = 0
	_definition = definition
	_all_recipes = recipes
	_recipes = Profile.compatible(recipes,_device.get("recipeGroup"))
	_snapshot = snapshot
	_items = items
	_layout = layout
	_definitions = definitions
	_query = ""
	_item_page = 0
	_section = 0
	_reference = 0
	_page = 0
	_fluid_mode = false
	_render_all()

func _has_fluid_ports(definition: Dictionary) -> bool:
	for p: Dictionary in LayoutData.records(definition.get("ports", [])):
		if str(p.get("medium", "")) == "Pipe":
			return true
	return false

func _render_all() -> void:
	var def_id: String = str(_device.get("definition", ""))
	var dname: String = str(_definition.get("name", def_id))
	_header_icon.texture = GameAssets.device_icon(def_id)
	(_header_icon.get_parent() as Control).visible = _header_icon.texture != null
	_header_title.text = dname
	if LayoutData.is_standard_tank(_device):
		_header_title.text += "  ·  容量 %d" % LayoutData.tank_capacity(_device, _definition)
	_header_power.text = "额定功率  "+Profile.power(_definition)

	var enabled: bool = _device.get("enabled", true) as bool
	WorkbenchStyle.apply_segment_style(_btn_on, enabled)
	WorkbenchStyle.apply_segment_style(_btn_off, not enabled)

	var phases := _input_phases()
	_mode_btn.visible = _can_feed() and "固态" in phases and phases.size() > 1
	_mode_btn.text = "取消流体筛选" if _fluid_mode else "只看流体"
	_stage.device = _device
	_stage.definition = _definition
	_stage.fluid_mode = _fluid_mode
	_stage._progress = _progress_ratio()
	_stage.accept_items = _can_feed()
	_stage.queue_redraw()

	_render_left_column()
	_render_right_side_column()
	_render_recipe_bar()
	_render_footer_status()

func _render_left_column() -> void:
	WorkbenchStyle.clear(_left_body)
	_item_filter_btns.clear()
	_item_tiles.clear()

	var id := str(_device.get("definition",""))
	if id == "gas_pump_1":
		_build_gas_source()
	elif _can_feed():
		_build_item_picker_left()
	else:
		_left_body.add_child(WorkbenchStyle.heading(Profile.family(_definition)))
		_left_body.add_child(HSeparator.new())
		var origin := Profile.extractor(id)
		if not origin.is_empty():
			_left_body.add_child(WorkbenchStyle.note("将设备放在%s上，用输出端连接下游。" % origin))
			_left_body.add_child(WorkbenchStyle.label("设定供料量 / 分", 30, WorkbenchStyle.MUTED))
			for rv: int in [20, 30, 60, 120]:
				var btn := WorkbenchStyle.button(str(rv), _set_rate.bind(rv))
				WorkbenchStyle.apply_segment_style(btn,(_device.get("supplyRatePerMin") == rv) as bool)
				_left_body.add_child(btn)
		else:
			_left_body.add_child(WorkbenchStyle.note(Profile.purpose(_definition)))
			_left_body.add_child(Profile.fact("方向", "%d°" % ((_device.get("rotation",0) as int)*90)))
			_left_body.add_child(Profile.fact("端口数",str((_definition.get("ports",[]) as Array).size())))
			if _definition.get("role") == "Gate":
				_gate_controls()

func _gate_controls() -> void:
	var gate: Dictionary = (_device.gate as Dictionary).duplicate() if _device.get("gate") is Dictionary else {}
	var medium := "Pipe" if str(_device.definition).contains("pipe") else "Belt"
	var filter := OptionButton.new()
	filter.fit_to_longest_item = false
	filter.get_popup().add_theme_font_size_override("font_size",30)
	filter.add_item("允许所有物料")
	var values: Array[String] = [""]
	for raw: Variant in _items:
		var item := _items[raw] as Dictionary
		if item.get("medium") == medium:
			values.append(str(raw))
			filter.add_item(str(item.get("name",raw)))
			if raw == gate.get("allowedItem"):
				filter.select(values.size()-1)
	_left_body.add_child(filter)
	_left_body.add_child(WorkbenchStyle.label("配额（0 为不限）"))
	var quota := SpinBox.new()
	quota.max_value = 5000
	quota.value = 0 if gate.get("quota")==null else gate.quota as int
	_left_body.add_child(quota)
	_left_body.add_child(WorkbenchStyle.primary_button("应用准入条件",func() -> void:
		gate["allowedItem"] = null if filter.selected == 0 else values[filter.selected]
		gate["quota"] = null if quota.value == 0 else int(quota.value)
		_device["gate"] = gate
		_snapshot = {}
		field_updated.emit(str(_device.id),"gate",gate,true)
		_render_all()
	))

func _can_feed() -> bool:
	return not _recipes.is_empty() or not Profile.phase(str(_device.get("definition",""))).is_empty() or _definition.get("role") in ["Source","Sink","DepotOut","DepotIn"]

func _set_rate(rate: int) -> void:
	_device["supplyRatePerMin"] = rate
	_snapshot = {}
	field_updated.emit(str(_device.id),"supplyRatePerMin",rate,false)
	_render_all()

# 转化设备的模式名称可能指产物。以当前组的实际投入推导允许相态。
func _input_phases() -> Array[String]:
	var fixed := Profile.phase(str(_device.definition))
	var phases: Array[String] = []
	if not fixed.is_empty():
		phases.append(fixed)
		return phases
	for recipe: Dictionary in _recipes:
		for slot: Variant in recipe.get("inputs",[]):
			for entry: Dictionary in LayoutData.records(slot):
				var phase := str((_items.get(entry.item,{}) as Dictionary).get("phase",""))
				if not phase.is_empty() and phase not in phases:
					phases.append(phase)
	if phases.is_empty():
		phases.append("固态")
	return phases

func _build_item_picker_left() -> void:
	var hdr: HBoxContainer = HBoxContainer.new()
	hdr.add_theme_constant_override("separation", 8)
	_left_body.add_child(hdr)
	hdr.add_child(WorkbenchStyle.heading("初始物料"))

	# 分类筛选 + 搜索框
	var filter_row: HBoxContainer = HBoxContainer.new()
	filter_row.add_theme_constant_override("separation", 6)
	_left_body.add_child(filter_row)
	for pair: Array in [[0, "全部"], [1, "固体"], [2, "流体"]]:
		var idx: int = pair[0] as int
		var fb: Button = WorkbenchStyle.button(str(pair[1]), func() -> void:
			if _fluid_mode and idx != 2:
				_toggle_fluid_mode()
			_item_filter = idx
			_item_page = 0
			_populate_item_grid()
		)
		filter_row.add_child(fb)
		var phases := _input_phases()
		fb.disabled = idx == 1 and "固态" not in phases
		if phases.size() == 1:
			fb.visible = idx == 0
			if idx == 0:
				fb.text = phases[0]+"物料"
		_item_filter_btns.append(fb)

	_item_search = LineEdit.new()
	_item_search.placeholder_text = "搜索物料名称…"
	_item_search.clear_button_enabled = true
	_item_search.text = _query
	_item_search.text_changed.connect(func(v: String) -> void:
		_item_page = 0
		_query = v
		_populate_item_grid()
	)
	_left_body.add_child(_item_search)

	var pager := HBoxContainer.new()
	_left_body.add_child(pager)
	_item_prev = WorkbenchStyle.ghost_button("上一页",_turn_items.bind(-1))
	_item_next = WorkbenchStyle.ghost_button("下一页",_turn_items.bind(1))
	_item_counter = WorkbenchStyle.label("")
	_item_counter.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_item_counter.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	pager.add_child(_item_prev)
	pager.add_child(_item_counter)
	pager.add_child(_item_next)
	_item_grid = GridContainer.new()
	_item_grid.columns = 2
	_item_grid.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_item_grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_item_grid.add_theme_constant_override("h_separation", 8)
	_item_grid.add_theme_constant_override("v_separation", 8)
	_left_body.add_child(_item_grid)
	_populate_item_grid()

	# 独立数量滑条区（带清晰边框）
	var qty_box: PanelContainer = PanelContainer.new()
	var qsb: ChamferStyleBox = WorkbenchStyle.box(Color("#131A22", 0.96), WorkbenchStyle.STROKE_BRIGHT, 10, 0)
	qsb.cut_br = 8.0
	qsb.border_width = 1.6
	qty_box.add_theme_stylebox_override("panel", qsb)
	_left_body.add_child(qty_box)

	var qcol: VBoxContainer = VBoxContainer.new()
	qcol.add_theme_constant_override("separation", 6)
	qty_box.add_child(qcol)

	var qtop: HBoxContainer = HBoxContainer.new()
	qcol.add_child(qtop)
	var standard_tank: bool = not Profile.phase(str(_device.definition)).is_empty()
	var limit := Profile.capacity(_device, _definition)
	if _snapshot.get("capacity") != null and (_snapshot.capacity as int)>0:
		limit = _snapshot.capacity as int
	if limit <= 0:
		limit = 100 if Profile.supply(_definition) else 50
	_qty = clampi(_qty, 1, limit)
	qtop.add_child(WorkbenchStyle.label("初始投入", WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED))
	qtop.add_child(WorkbenchStyle.spacer())
	_qty_value_lbl = WorkbenchStyle.kpi_label(str(_qty), WorkbenchStyle.FONT_TITLE, WorkbenchStyle.ACCENT)
	qtop.add_child(_qty_value_lbl)
	qtop.add_child(WorkbenchStyle.label(" / %d" % limit,30,WorkbenchStyle.MUTED))

	_qty_slider = HSlider.new()
	_qty_slider.min_value = 1
	_qty_slider.max_value = limit
	_qty_slider.step = 1
	_qty_slider.value = _qty
	_qty_slider.value_changed.connect(func(v: float) -> void:
		_qty = int(roundf(v))
		if is_instance_valid(_qty_value_lbl):
			_qty_value_lbl.text = str(_qty)
	)
	qcol.add_child(_qty_slider)

	var qpresets: HBoxContainer = HBoxContainer.new()
	qpresets.add_theme_constant_override("separation", 6)
	qcol.add_child(qpresets)
	var amounts: Array[int] = [1, 10, 25, limit]
	if standard_tank:
		amounts = [1, 10, 100, limit]
	var added: Array[int] = []
	for pv: int in amounts:
		if pv > limit or added.has(pv):
			continue
		added.append(pv)
		var pb: Button = WorkbenchStyle.secondary_button("%d" % pv, func() -> void:
			_qty = pv
			_qty_slider.value = pv
			_qty_value_lbl.text = str(pv)
		)
		pb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		qpresets.add_child(pb)

	var act_row: HBoxContainer = HBoxContainer.new()
	act_row.add_theme_constant_override("separation", 8)
	qcol.add_child(act_row)
	var inject_btn: Button = WorkbenchStyle.primary_button("+ 投入所选", _inject_selected_item)
	inject_btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	act_row.add_child(inject_btn)
	act_row.add_child(WorkbenchStyle.ghost_button("清空", _clear_inputs))

func _turn_items(delta: int) -> void:
	_item_page += delta
	_populate_item_grid()
	UiMotion.stagger_children(_item_grid)

func _populate_item_grid() -> void:
	if not is_instance_valid(_item_grid):
		return
	for i: int in range(_item_filter_btns.size()):
		WorkbenchStyle.apply_segment_style(_item_filter_btns[i], i == _item_filter)
	WorkbenchStyle.clear(_item_grid)
	_item_tiles.clear()

	var q: String = _item_search.text.strip_edges().to_lower() if is_instance_valid(_item_search) else ""
	var prioritized: Array[String] = []
	# 优先把当前设备配方相关物料排在最前面！
	for r: Dictionary in Profile.observed(_snapshot,_recipes) + _recipes:
		for grp: Variant in r.get("inputs", []) as Array:
			for e: Dictionary in LayoutData.records(grp):
				var iid: String = str(e.get("item", ""))
				if not iid.is_empty() and not prioritized.has(iid):
					prioritized.append(iid)
	for raw_k: Variant in _items:
		var iid: String = str(raw_k)
		if not prioritized.has(iid):
			prioritized.append(iid)

	var found: Array[String] = []
	var phases := _input_phases()
	for iid: String in prioritized:
		var meta: Dictionary = _items.get(iid, {}) as Dictionary
		var iname: String = str(meta.get("name", iid))
		if meta.get("phase") not in phases:
			continue
		var is_fl := _is_fluid(iid, meta)
		if _fluid_mode and not is_fl:
			continue
		if _item_filter == 1 and is_fl:
			continue
		if _item_filter == 2 and not is_fl:
			continue
		if not q.is_empty() and not (q in iname.to_lower() or q in iid.to_lower()):
			continue
		found.append(iid)
	var pages := maxi(1, ceili(found.size()/4.0))
	_item_page = clampi(_item_page,0,pages-1)
	_item_prev.disabled = _item_page == 0
	_item_next.disabled = _item_page == pages-1
	_item_counter.text = "%d / %d" % [_item_page+1,pages] if not found.is_empty() else "无匹配"
	var batch: Array[String] = found.slice(_item_page*4,_item_page*4+4)
	if not batch.has(_selected_item_id):
		_selected_item_id = batch[0] if not batch.is_empty() else ""
	for iid: String in batch:
		var iname := Profile.item_name(_items,iid)
		var is_fl := _is_fluid(iid,_items.get(iid,{}) as Dictionary)
		var tile: DragItemTile = DragItemTile.new()
		tile.setup(iid, iname, is_fl, func() -> int: return _qty)
		tile.picked.connect(_on_item_tile_picked)
		if _selected_item_id.is_empty():
			_selected_item_id = iid
		tile.set_selected(iid == _selected_item_id)
		_item_grid.add_child(tile)
		_item_tiles.append(tile)

func _on_item_tile_picked(iid: String) -> void:
	_selected_item_id = iid
	for t: DragItemTile in _item_tiles:
		t.set_selected(t.item_id == iid)

func _build_gas_source() -> void:
	var vent := LayoutData.vent_at(_layout,BoardGeometry.device_rect(_device,_definition))
	_left_body.add_child(WorkbenchStyle.heading("采集环境"))
	_left_body.add_child(Profile.fact("气种","未覆盖气矿" if vent.is_empty() else Profile.item_name(_items,str(vent.itemId)),WorkbenchStyle.PIPE))
	var base := vent.get("ratePerMin",0) as int
	_left_body.add_child(Profile.fact("基础产量","%d / 分" % base))
	_left_body.add_child(HSeparator.new())
	_left_body.add_child(WorkbenchStyle.label("自定义产速 / 分"))
	var rate := SpinBox.new()
	rate.name = "GasRate"
	rate.min_value = 0
	rate.max_value = 100000
	rate.value = (_device.supplyRatePerMin as int) if _device.get("supplyRatePerMin") != null else base
	rate.get_line_edit().add_theme_font_size_override("font_size", 34)
	rate.get_line_edit().select_all_on_focus = true
	_left_body.add_child(rate)
	var slider := HSlider.new()
	slider.name = "GasSlider"
	slider.custom_minimum_size.y = 48
	slider.max_value = maxf(120,rate.value)
	slider.value = rate.value
	_left_body.add_child(slider)
	slider.value_changed.connect(func(v: float) -> void: rate.value = v)
	rate.value_changed.connect(func(value: float) -> void:
		slider.max_value = maxf(slider.max_value,value)
		slider.set_value_no_signal(value)
		_device["supplyRatePerMin"] = int(value)
		_snapshot = {}
		field_updated.emit(str(_device.id),"supplyRatePerMin",int(value),true)
		_render_right_side_column()
		_render_footer_status()
	)
	_left_body.add_child(WorkbenchStyle.secondary_button("跟随矿点基础产量",func() -> void:
		_device["supplyRatePerMin"] = null
		_snapshot = {}
		field_updated.emit(str(_device.id),"supplyRatePerMin",null,true)
		_render_all()
	))
	if not vent.is_empty():
		_left_body.add_child(WorkbenchStyle.ghost_button("查看独立气矿  →",edit_vent.emit.bind(str(vent.id))))
	_left_body.add_child(WorkbenchStyle.note("气种由矿点决定。泵须整体放在 AIC 外，未覆盖气矿时不产气。",WorkbenchStyle.MUTED))

func _show_section(index: int) -> void:
	_section = index
	_page = 0
	_render_right_side_column()
	UiMotion.stagger_children(_right_side_col)

func _render_right_side_column() -> void:
	WorkbenchStyle.clear(_right_side_col)
	_right_side_col.show()
	var tabs := HBoxContainer.new()
	_right_side_col.add_child(tabs)
	var captions: Array[String] = ["规格" if _recipes.is_empty() else "配方", "库存", "端口"]
	for i: int in range(captions.size()):
		var btn := WorkbenchStyle.button(captions[i],_show_section.bind(i))
		WorkbenchStyle.apply_tab_style(btn,i == _section)
		btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		tabs.add_child(btn)
	var rows: Array[Control] = []
	if _section == 2:
		var ports := BoardGeometry.ports(_device,_definition)
		ports.sort_custom(func(a: Dictionary,b: Dictionary) -> bool: return (a.direction == "Output" and b.direction != "Output") as bool)
		for port: Dictionary in ports:
			var ref: Dictionary = port.ref as Dictionary
			var side := BoardGeometry.STEPS.find(port.step as Vector2i)
			var desc := "%s · %s" % [["北","东","南","西"][side],"输入" if port.direction == "Input" else "输出"]
			var pipe: bool = port.medium == "Pipe"
			if port.direction == "Output" and _definition.get("role") in ["Reactor","ExpandedReactor"]:
				rows.append(_output_filter(str(ref.port),str(port.medium)))
			else:
				rows.append(Profile.fact(desc,("管道 " if pipe else "传送带 ")+str(ref.port),WorkbenchStyle.PIPE if pipe else WorkbenchStyle.BELT))
		if rows.is_empty():
			rows.append(WorkbenchStyle.note("此设备没有物流端口。"))
	elif _section == 1:
		var dense: Dictionary = _dict(_snapshot.get("dense"))
		if not dense.is_empty():
			rows.append_array(_dense_stock_rows(dense))
		for stock: Array in [["初始投入","inputStock"],["初始产出","outputStock"],["终态投入","inputs"],["终态产出","outputs"]]:
			var source: Dictionary = _device if stock[1] in ["inputStock","outputStock"] else _snapshot
			var values: Dictionary = source.get(stock[1],{}) as Dictionary
			for raw: Variant in values:
				var row := _material(str(stock[0]).replace("终态","采样") if _snapshot.has("atMs") else str(stock[0]),str(raw),(values[raw] as int))
				if stock[1] in ["inputStock","outputStock"]:
					var buttons := HBoxContainer.new()
					var group := VBoxContainer.new()
					group.add_child(row)
					group.add_child(buttons)
					for amount: int in [1,10,0]:
						var remove := WorkbenchStyle.secondary_button("取出 %d" % amount if amount else "清空", _take.bind(str(stock[1]),str(raw),amount))
						remove.size_flags_horizontal = Control.SIZE_EXPAND_FILL
						buttons.add_child(remove)
					rows.append(group)
				else:
					rows.append(row)
		if rows.is_empty():
			rows.append(WorkbenchStyle.note("当前没有库存记录。",WorkbenchStyle.MUTED))
	elif not _recipes.is_empty():
		var active := Profile.observed(_snapshot,_all_recipes)
		var reference: bool = active.is_empty()
		if reference:
			active.append(_recipes[_reference])
		for i: int in range(active.size()):
			var recipe: Dictionary = active[i]
			rows.append(Profile.fact("参考配方" if reference else "配方 %d" % (i+1),Profile.duration(recipe),WorkbenchStyle.ACCENT))
			var groups: Array = recipe.get("inputs",[]) as Array
			for j: int in range(groups.size()):
				for entry: Dictionary in LayoutData.records(groups[j]):
					rows.append(_material("投入" if groups.size()==1 else "组%d" % (j+1),str(entry.item),(entry.count as int)))
			for entry: Dictionary in LayoutData.records(recipe.get("outputs",[])):
				rows.append(_material("产出",str(entry.item),(entry.count as int)))
	else:
		rows.append(Profile.fact("类型",Profile.family(_definition)))
		var capacity := Profile.capacity(_device,_definition)
		if capacity > 0:
			var used := Profile.total(_device.get("inputStock",{}) as Dictionary)+Profile.total(_device.get("outputStock",{}) as Dictionary)
			rows.append(Profile.fact("初始占用","%d / %d" % [used,capacity],WorkbenchStyle.PIPE))
		if Profile.supply(_definition) and _device.get("definition") != "gas_pump_1":
			var rate: Variant = _device.get("supplyRatePerMin")
			rows.append(Profile.fact("设定供料","随资源配置" if rate == null else "%d / 分" % (rate as int)))
		for raw: Variant in (_device.get("portItems",{}) as Dictionary).values():
			rows.append(Profile.fact("指定物料",Profile.item_name(_items,str(raw))))
		rows.append(Profile.fact("输入",Profile.ports(_definition,"Input")))
		rows.append(Profile.fact("输出",Profile.ports(_definition,"Output")))
	var per_page := 2 if _section == 1 else (5 if rows.size() == 5 else 4)
	var pages := maxi(1,ceili(float(rows.size())/per_page))
	_page = clampi(_page,0,pages-1)
	for i: int in range(rows.size()):
		if i / per_page == _page:
			var card := PanelContainer.new()
			card.add_theme_stylebox_override("panel",WorkbenchStyle.box(WorkbenchStyle.CARD,WorkbenchStyle.STROKE,10))
			card.add_child(rows[i])
			_right_side_col.add_child(card)
		else:
			rows[i].free()
	if pages > 1:
		var nav := HBoxContainer.new()
		nav.alignment = BoxContainer.ALIGNMENT_CENTER
		_right_side_col.add_child(nav)
		nav.add_child(WorkbenchStyle.ghost_button("上一页",_turn_section.bind(-1)))
		nav.add_child(WorkbenchStyle.label("%d / %d" % [_page+1,pages]))
		nav.add_child(WorkbenchStyle.ghost_button("下一页",_turn_section.bind(1)))

func _output_filter(port: String, medium: String) -> Control:
	var selector := OptionButton.new()
	selector.fit_to_longest_item = false
	selector.get_popup().add_theme_font_size_override("font_size",30)
	var assigned := (_device.get("portItems",{}) as Dictionary).duplicate()
	var ids: Array[String] = [""]
	selector.add_item(port+"  /  自动输出")
	for rec: Dictionary in _all_recipes:
		for output: Dictionary in LayoutData.records(rec.get("outputs",[])):
			var id := str(output.item)
			if id in ids or (_items.get(id,{}) as Dictionary).get("medium") != medium:
				continue
			ids.append(id)
			selector.add_item(port+"  /  "+Profile.item_name(_items,id))
			if assigned.get(port) == id:
				selector.select(ids.size()-1)
	selector.item_selected.connect(func(i: int) -> void:
		if i == 0:
			assigned.erase(port)
		else:
			assigned[port] = ids[i]
		_device["portItems"] = assigned
		_snapshot = {}
		field_updated.emit(str(_device.id),"portItems",assigned,true)
		_render_all()
	)
	return selector

func _turn_section(delta: int) -> void:
	_page += delta
	_render_right_side_column()

func _material(kind: String, iid: String, count: int) -> Control:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation",10)
	row.add_child(WorkbenchStyle.label(kind,30,WorkbenchStyle.PIPE if kind.ends_with("产出") else WorkbenchStyle.MUTED))
	var icon := TextureRect.new()
	icon.texture = GameAssets.item_icon(iid)
	icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	icon.custom_minimum_size = Vector2(46,46)
	row.add_child(icon)
	var title := WorkbenchStyle.note(Profile.item_name(_items,iid))
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(title)
	row.add_child(WorkbenchStyle.mono_label("×%d" % count))
	return row

# dense 帧的逐槽内容物（游戏原生口径）：组、槽位、物品、数量、预留。
static func _dict(value: Variant) -> Dictionary:
	return value as Dictionary if value is Dictionary else {}

func _dense_stock_rows(dense: Dictionary) -> Array[Control]:
	var rows: Array[Control] = []
	var slots: Array = LayoutData.records(dense.get("slotItems", []))
	var capacity := _snapshot.get("capacity", 0) as int
	var is_tank: bool = LayoutData.is_standard_tank(_device)
	if is_tank:
		var total := 0
		var fluid: String = ""
		var reserved := 0
		for slot: Dictionary in slots:
			var count: int = slot.get("count", 0) as int
			var item: String = str(slot.get("itemType", ""))
			total += count
			reserved += slot.get("reserved", 0) as int
			if not item.is_empty() and count > 0:
				fluid = item
		var fill: String = "%d / %d" % [total, capacity] if capacity > 0 else str(total)
		if fluid.is_empty():
			rows.append(WorkbenchStyle.note("罐内为空 · 液位 %s" % fill, WorkbenchStyle.MUTED))
		else:
			rows.append(_material("罐内物料" if total > 0 else "罐内为空", fluid, total))
			if capacity > 0:
				rows.append(Profile.fact("液位", "%d / %d" % [total, capacity], WorkbenchStyle.PIPE))
			if reserved > 0:
				rows.append(Profile.fact("预留给输送", "%d 份" % reserved, WorkbenchStyle.BELT))
		return rows
	for slot: Dictionary in slots:
		var item: String = str(slot.get("itemType", ""))
		var count: int = slot.get("count", 0) as int
		var reserved: int = slot.get("reserved", 0) as int
		var group: String = _dense_group_label(str(slot.get("storageGroupId", "")))
		var slot_id: String = str(slot.get("slotId", ""))
		if item.is_empty() or count <= 0:
			rows.append(WorkbenchStyle.note("%s · %s：空" % [group, slot_id], WorkbenchStyle.MUTED))
			continue
		var row := _material(group, item, count)
		if reserved > 0:
			row.add_child(WorkbenchStyle.mono_label("预留 %d" % reserved))
		rows.append(row)
	return rows

func _dense_group_label(group_id: String) -> String:
	var name: String = group_id
	for suffix: String in ["_buffer", "_view"]:
		if name.ends_with(suffix):
			name = name.substr(0, name.length() - suffix.length())
	return name

# dense 帧的通道进度：progressSeconds / desiredSeconds。
func _dense_progress_ratio(dense: Dictionary) -> float:
	var best := -1.0
	for channel: Variant in _dict(dense.get("channelRecipes")):
		var info: Dictionary = _dict(_dict(dense.get("channelRecipes")).get(channel))
		var desired: float = info.get("desiredSeconds", 0) as float
		if desired > 0:
			best = maxf(best, clampf((info.get("progressSeconds", 0) as float) / desired, 0, 1))
	return best

func _render_recipe_bar() -> void:
	WorkbenchStyle.clear(_recipe_bar)
	var dual: bool = _definition.get("role") == "ExpandedReactor"
	if not _recipes.is_empty():
		_recipe_bar.add_child(Profile.mode_picker(_device,_all_recipes,_pick_mode))
		if Profile.observed(_snapshot,_all_recipes).is_empty():
			var preview := OptionButton.new()
			preview.fit_to_longest_item = false
			preview.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			preview.get_popup().add_theme_font_size_override("font_size",30)
			for rec: Dictionary in _recipes:
				preview.add_item("查阅  /  "+str(rec.get("name","")))
			preview.select(_reference)
			preview.tooltip_text = preview.text
			preview.item_selected.connect(func(idx: int) -> void:
				_reference = idx
				preview.tooltip_text = preview.text
				_show_section(0)
			)
			_recipe_bar.add_child(preview)
		else:
			_recipe_bar.add_child(WorkbenchStyle.spacer())
			_recipe_bar.add_child(WorkbenchStyle.label("按仿真记录显示"))
		if dual:
			var toggle := CheckButton.new()
			toggle.text = "自动清堵"
			toggle.button_pressed = _device.get("autoClear",true) as bool
			toggle.toggled.connect(func(v: bool) -> void:
				_device["autoClear"] = v
				_snapshot = {}
				field_updated.emit(str(_device.id),"autoClear",v,true)
				_render_all()
			)
			_recipe_bar.add_child(toggle)
	else:
		var attached := Profile.connections(_layout,str(_device.id))
		var origin := LayoutData.point(_device.at)
		_recipe_bar.add_child(WorkbenchStyle.label("位置   (%d, %d)" % [origin.x,origin.y]))
		_recipe_bar.add_child(WorkbenchStyle.spacer())
		if not (_definition.get("ports",[]) as Array).is_empty():
			_recipe_bar.add_child(WorkbenchStyle.label("已接线路   %d 入   /   %d 出" % [attached[0],attached[1]],30,WorkbenchStyle.PIPE))
		else:
			_recipe_bar.add_child(WorkbenchStyle.label(Profile.family(_definition),30,WorkbenchStyle.MUTED))
	if not (_device.get("outputStock",{}) as Dictionary).is_empty():
		_recipe_bar.add_child(WorkbenchStyle.secondary_button("清空初始产出",_collect_all_outputs))

func _pick_mode(group: Variant) -> void:
	_device["recipeGroup"] = group
	_device["recipeIds"] = []
	_reference = 0
	_recipes = Profile.compatible(_all_recipes,group)
	_item_filter = 0
	_query = ""
	_fluid_mode = false
	_snapshot = {}
	_page = 0
	_section = 0
	_item_page = 0
	_selected_item_id = ""
	field_updated.emit(str(_device.id),"recipeGroup",group,true)
	_render_all()

func _progress_ratio() -> float:
	var dense: Dictionary = _dict(_snapshot.get("dense"))
	if not dense.is_empty():
		return _dense_progress_ratio(dense)
	var progress := _snapshot.get("progressMs",{}) as Dictionary
	for recipe: Dictionary in Profile.observed(_snapshot,_recipes):
		var duration := recipe.get("durationMs",0) as float
		if duration > 0 and progress.has(recipe.id):
			return clampf((progress[recipe.id] as float)/duration,0,1)
	return -1.0

func show_sample(snapshot: Dictionary) -> void:
	var refresh: bool = Profile.observed(_snapshot,_all_recipes) != Profile.observed(snapshot,_all_recipes)
	_snapshot = snapshot
	_stage._progress = _progress_ratio()
	_stage.queue_redraw()
	if refresh or _section == 1:
		_render_right_side_column()
	if refresh:
		_render_recipe_bar()
	_render_footer_status()

func _render_footer_status() -> void:
	var enabled: bool = _device.get("enabled", true) as bool
	var st: String = str(_snapshot.get("status", ""))
	var prefix := "仿真终态 · "
	if _snapshot.has("atMs"):
		prefix = LayoutData.timestamp((_snapshot.atMs as float)/1000.0)+" · "
		if st.is_empty():
			st = "暂无采样"
	var dense: Dictionary = _dict(_snapshot.get("dense"))
	if not dense.is_empty() and enabled:
		_render_dense_footer(prefix, dense)
		return
	if not enabled:
		_bottom_status_lbl.text = "■■  已停用"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.MUTED)
		_bottom_status_bar.color = WorkbenchStyle.MUTED
	elif st == "OutputBlocked":
		_bottom_status_lbl.text = prefix+"输出堵塞，请检查下游"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.ALERT)
		_bottom_status_bar.color = WorkbenchStyle.ALERT
	elif st == "PausedPower":
		_bottom_status_lbl.text = prefix+"供电中断"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.ALERT)
		_bottom_status_bar.color = WorkbenchStyle.ALERT
	else:
		var states: Dictionary = {"Idle": "空闲", "Running": "生产中", "MissingInput": "缺少原料",
			"PausedActivation": "等待激活", "AwaitingEvidence": "规则待核", "Cleared": "已清空", "Disabled": "已停用"}
		_bottom_status_lbl.text = "未仿真 · 初始配置" if st.is_empty() else prefix + str(states.get(st, st))
		if _device.get("definition") == "gas_pump_1" and LayoutData.vent_at(_layout,BoardGeometry.device_rect(_device,_definition)).is_empty():
			_bottom_status_lbl.text = "未覆盖气矿 · 无产出"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.ACCENT)
		_bottom_status_bar.color = WorkbenchStyle.ACCENT

# dense 帧原生状态：供电 + 通道状态 + 进度，游戏口径。
func _render_dense_footer(prefix: String, dense: Dictionary) -> void:
	var power: String = str(dense.get("powerStatus", ""))
	var blocked := false
	var working := false
	var waiting_recipe := false
	for channel: Variant in _dict(dense.get("channelRecipes")):
		var info: Dictionary = _dict(_dict(dense.get("channelRecipes")).get(channel))
		match str(info.get("state", "")):
			"waiting-output":
				blocked = true
			_:
				if (info.get("desiredSeconds", 0) as float) > 0.0:
					if str(info.get("recipeId", "")).is_empty():
						waiting_recipe = true
					elif (info.get("progressSeconds", 0) as float) > 0.0:
						working = true
	if power == "out-of-power-range":
		_bottom_status_lbl.text = prefix+"供电范围外 · 设备停止"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.ALERT)
		_bottom_status_bar.color = WorkbenchStyle.ALERT
	elif blocked:
		_bottom_status_lbl.text = prefix+"输出被下游拒绝 · 通道等待输出"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.ALERT)
		_bottom_status_bar.color = WorkbenchStyle.ALERT
	elif working:
		_bottom_status_lbl.text = prefix+"加工中"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.ACCENT)
		_bottom_status_bar.color = WorkbenchStyle.ACCENT
	elif waiting_recipe:
		_bottom_status_lbl.text = prefix+"待机 · 未选择配方或缺少原料"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.BELT)
		_bottom_status_bar.color = WorkbenchStyle.BELT
	else:
		_bottom_status_lbl.text = prefix+"待机"
		_bottom_status_lbl.add_theme_color_override("font_color", WorkbenchStyle.ACCENT)
		_bottom_status_bar.color = WorkbenchStyle.ACCENT

func _set_enabled(active: bool) -> void:
	_device["enabled"] = active
	_snapshot = {}
	field_updated.emit(str(_device.get("id", "")), "enabled", active, true)
	_render_all()

func _toggle_fluid_mode() -> void:
	_fluid_mode = not _fluid_mode
	_stage.fluid_mode = _fluid_mode
	_item_filter = 2 if _fluid_mode else 0
	_item_page = 0
	if _can_feed():
		_populate_item_grid()
	_mode_btn.text = "取消流体筛选" if _fluid_mode else "只看流体"
	_stage.queue_redraw()

func _on_stage_item_dropped(item_id: String, quantity: int, _slot_hint: String) -> void:
	_inject_item(item_id, quantity)

func _inject_selected_item() -> void:
	if _selected_item_id.is_empty():
		_bottom_status_lbl.text = "请先选择物料"
		return
	_inject_item(_selected_item_id, _qty)

func _inject_item(item_id: String, quantity: int) -> void:
	if (_items.get(item_id,{}) as Dictionary).get("phase") not in _input_phases():
		_bottom_status_lbl.text = "当前模式不接受此相态"
		return
	_section = 1
	_page = 0
	var inputs: Dictionary = (_device.get("inputStock", {}) as Dictionary).duplicate(true)
	var cur: int = inputs.get(item_id, 0) as int
	var amount: int = maxi(1, quantity)
	if not Profile.phase(str(_device.definition)).is_empty():
		var remaining: int = Profile.capacity(_device, _definition)
		for source: Dictionary in [inputs, _device.get("outputStock", {}) as Dictionary]:
			for key: Variant in source:
				var used: int = source[key] as int
				if used > 0 and key != item_id and Profile.phase(str(_device.definition)) != "固态":
					_bottom_status_lbl.text = "请先清空罐内的其他物料"
					return
				remaining -= used
		if amount > remaining:
			_bottom_status_lbl.text = "剩余容量 %d，请调整初始投入" % maxi(0, remaining)
			return
	elif cur + amount > int(_qty_slider.max_value):
		_bottom_status_lbl.text = "该槽剩余容量 %d" % maxi(0,int(_qty_slider.max_value)-cur)
		return
	inputs[item_id] = cur + amount
	_device["inputStock"] = inputs
	_snapshot = {}
	field_updated.emit(str(_device.get("id", "")), "inputStock", inputs, true)
	_render_all()

func _take(key: String, item: String, amount: int) -> void:
	var stock := (_device.get(key,{}) as Dictionary).duplicate()
	var remaining := (stock.get(item,0) as int)-amount
	if amount <= 0 or remaining <= 0:
		stock.erase(item)
	else:
		stock[item] = remaining
	_device[key] = stock
	_snapshot = {}
	field_updated.emit(str(_device.id),key,stock,true)
	_render_all()

func _clear_inputs() -> void:
	_device["inputStock"] = {}
	_snapshot = {}
	field_updated.emit(str(_device.get("id", "")), "inputStock", {}, true)
	_render_all()

func _collect_all_outputs() -> void:
	_device["outputStock"] = {}
	_snapshot = {}
	field_updated.emit(str(_device.get("id", "")), "outputStock", {}, true)
	UiSfx.play("complete")
	_render_all()

func _is_fluid(iid: String, meta: Dictionary) -> bool:
	if meta.get("medium") != null:
		return meta.medium == "Pipe"
	var k: String = str(meta.get("kind", "")).to_lower()
	return k in ["fluid", "liquid", "gas", "pipe"] or "liquid" in iid or "water" in iid or "gas" in iid
