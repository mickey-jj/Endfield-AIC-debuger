class_name DebugInspector
extends VBoxContainer

signal field_updated(device: String, key: String, value: Variant, refresh_panel: bool)
signal rotate_pressed
signal move_pressed
signal copy_pressed
signal stow_pressed
signal analyse_selection_pressed
signal simulate_selection_pressed
signal focus_element(element: String)
signal detail_requested(device_id: String)
signal dismissed

const Profile = preload("res://ui/device_profile.gd")
var _state_label: Label
var _enabled := true
var _tab := 0
var _current := ""
var _tabs: Array[Button] = []
var _sections: Array[VBoxContainer] = []

func _switch(index: int) -> void:
	_tab = index
	for i: int in range(_tabs.size()):
		WorkbenchStyle.apply_tab_style(_tabs[i],i == index)
		_sections[i].visible = i == index
	if get_parent() is ScrollContainer:
		(get_parent() as ScrollContainer).scroll_vertical = 0
	UiMotion.stagger_children(_sections[index])

func display(device: Dictionary, definition: Dictionary, recipes: Array[Dictionary], snapshot: Dictionary,
		items: Dictionary, route: Dictionary, count: int, issues: Array[Dictionary], layout: Dictionary = {}) -> void:
	WorkbenchStyle.clear(self)
	add_theme_constant_override("separation",6)
	_state_label = null
	_tabs.clear()
	_sections.clear()
	if _current != str(device.get("id","")):
		_current = str(device.get("id",""))
		_tab = 0
		if get_parent() is ScrollContainer:
			(get_parent() as ScrollContainer).scroll_vertical = 0
	if count > 1:
		_title("已选 %d 项" % count)
		_actions(self)
		add_child(WorkbenchStyle.primary_button("✦ 框选自动分析", analyse_selection_pressed.emit))
		add_child(WorkbenchStyle.secondary_button("⚡ 框选隔离调试", simulate_selection_pressed.emit))
	elif not device.is_empty():
		_render_device(device, definition, recipes, snapshot, items,layout)
	elif not route.is_empty():
		var pipe: bool = route.get("medium") == "Pipe"
		_title("管道" if pipe else "传送带")
		var capacity: int = 120 if pipe else 30
		var cells: int = LayoutData.records(route.get("cells", [])).size()
		add_child(WorkbenchStyle.mono_label("%d 格 · %d/分" % [cells, capacity], WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED))
		if route.get("to") == null:
			var warn_c: PanelContainer = PanelContainer.new()
			warn_c.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.BELT, WorkbenchStyle.CARD, 10))
			warn_c.add_child(WorkbenchStyle.label("末端未连接", WorkbenchStyle.FONT_BODY, WorkbenchStyle.BELT))
			add_child(warn_c)
		add_child(WorkbenchStyle.secondary_button("收纳路线  F", stow_pressed.emit))
	elif not issues.is_empty():
		_title("布局体检（%d 项）" % issues.size())
	if not issues.is_empty():
		add_child(HSeparator.new())
		var limit: int = mini(issues.size(), 6)
		for idx: int in range(limit):
			var issue: Dictionary = issues[idx]
			var description: String = issue.get("message", "") as String
			var code: String = issue.get("rule", "") as String
			var element: Variant = issue.get("element")
			var severity: String = issue.get("severity", "") as String
			var color: Color = WorkbenchStyle.BELT if severity == "Warning" else WorkbenchStyle.ALERT
			var card: PanelContainer = PanelContainer.new()
			card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(color, WorkbenchStyle.CARD, 10))
			var col: VBoxContainer = VBoxContainer.new()
			col.add_theme_constant_override("separation", 6)
			card.add_child(col)
			var hdr: HBoxContainer = HBoxContainer.new()
			col.add_child(hdr)
			var code_lbl: Label = WorkbenchStyle.label(code, WorkbenchStyle.FONT_BODY, color)
			code_lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
			code_lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			hdr.add_child(code_lbl)
			if element is String and not (element as String).is_empty():
				hdr.add_child(WorkbenchStyle.secondary_button("定位 →", focus_element.emit.bind(element as String)))
			col.add_child(WorkbenchStyle.note(description, WorkbenchStyle.TEXT))
			add_child(card)

func _title(caption: String) -> void:
	var line: HBoxContainer = HBoxContainer.new()
	add_child(line)
	var name_here: Label = WorkbenchStyle.heading(caption)
	name_here.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	name_here.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	line.add_child(name_here)
	line.add_child(WorkbenchStyle.ghost_button("×", dismissed.emit))

func _actions(parent: VBoxContainer) -> void:
	var commands: HBoxContainer = HBoxContainer.new()
	commands.add_theme_constant_override("separation", 8)
	parent.add_child(commands)
	commands.add_child(WorkbenchStyle.secondary_button("旋转", rotate_pressed.emit))
	commands.add_child(WorkbenchStyle.secondary_button("移动", move_pressed.emit))
	commands.add_child(WorkbenchStyle.secondary_button("复制", copy_pressed.emit))
	commands.add_child(WorkbenchStyle.ghost_button("收纳", stow_pressed.emit))
	for node: Node in commands.get_children():
		(node as Control).size_flags_horizontal = Control.SIZE_EXPAND_FILL

func _render_device(device: Dictionary, definition: Dictionary, recipes: Array[Dictionary],
		snapshot: Dictionary, items: Dictionary, layout: Dictionary) -> void:
	var id: String = device.get("id", "") as String
	var def_id := str(device.get("definition",""))
	var hero := HBoxContainer.new()
	hero.add_theme_constant_override("separation",14)
	add_child(hero)
	var icon := TextureRect.new()
	icon.texture = GameAssets.device_icon(def_id)
	icon.visible = icon.texture != null
	icon.custom_minimum_size = Vector2(84,84)
	icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	hero.add_child(icon)
	var names := VBoxContainer.new()
	names.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	hero.add_child(names)
	var title := WorkbenchStyle.heading(str(definition.get("name",id)))
	title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	names.add_child(title)
	names.add_child(WorkbenchStyle.note(Profile.family(definition),WorkbenchStyle.MUTED))
	hero.add_child(WorkbenchStyle.ghost_button("关闭",dismissed.emit))
	var tabs := HBoxContainer.new()
	add_child(tabs)
	var captions: Array[String] = ["概览","设置","物料"]
	if not (definition.get("ports",[]) as Array).is_empty():
		captions.append("端口")
	for i: int in range(captions.size()):
		var btn := WorkbenchStyle.button(captions[i],_switch.bind(i))
		btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		tabs.add_child(btn)
		_tabs.append(btn)
		var pane := VBoxContainer.new()
		pane.add_theme_constant_override("separation",5)
		_sections.append(pane)
		add_child(pane)
	var overview := _sections[0]
	var advanced := _sections[1]
	var dims := BoardGeometry.device_rect(device,definition)
	var status := str(snapshot.get("status",""))
	var enabled := device.get("enabled",true) as bool
	var running := _status(status) if enabled else "已停用"
	var tone := WorkbenchStyle.OK if status == "Running" and enabled else WorkbenchStyle.MUTED
	if status in ["OutputBlocked","PausedPower","PausedActivation"] and enabled:
		tone = WorkbenchStyle.ALERT
	var state := PanelContainer.new()
	state.add_theme_stylebox_override("panel",WorkbenchStyle.tactical_card(tone,WorkbenchStyle.WELL,8))
	var stats := VBoxContainer.new()
	stats.add_theme_constant_override("separation",0)
	state.add_child(stats)
	var state_row := Profile.fact("状态",running if not running.is_empty() else "未仿真",tone)
	_enabled = enabled
	_state_label = state_row.get_child(1) as Label
	stats.add_child(state_row)
	update_state(snapshot)
	stats.add_child(Profile.fact("位置","(%d, %d)   /   %d × %d 格" % [dims.position.x,dims.position.y,dims.size.x,dims.size.y]))
	stats.add_child(Profile.fact("额定功率",Profile.power(definition),WorkbenchStyle.PIPE))
	var dense: Dictionary = snapshot.get("dense", {}) as Dictionary
	if not dense.is_empty():
		stats.add_child(_dense_supply_row(dense))
	overview.add_child(state)
	var inputs: Dictionary = device.get("inputStock",{}) as Dictionary
	var outputs: Dictionary = device.get("outputStock",{}) as Dictionary
	if not recipes.is_empty():
		var modes := Profile.mode_picker(device,recipes,func(group: Variant) -> void:
			field_updated.emit(id,"recipeGroup",group,true)
		)
		if modes.disabled:
			modes.free()
		else:
			overview.add_child(modes)
		var count := Profile.compatible(recipes,device.get("recipeGroup")).size()
		overview.add_child(Profile.fact("配方 %d 种" % count,"单槽容量 %d" % Profile.capacity(device,definition)))
		if snapshot.is_empty():
			overview.add_child(Profile.fact("输入",Profile.ports(definition,"Input")))
			overview.add_child(Profile.fact("输出",Profile.ports(definition,"Output")))
		for rec: Dictionary in Profile.observed(snapshot,recipes).slice(0,2):
			for product: Dictionary in LayoutData.records(rec.get("outputs",[])).slice(0,1):
				var name_here := Profile.item_name(items,str(product.item))
				overview.add_child(Profile.fact(Profile.duration(rec),"%s × %d" % [name_here,product.count],WorkbenchStyle.ACCENT))
	elif not Profile.phase(def_id).is_empty():
		overview.add_child(Profile.fact("初始库存","%d / %d" % [Profile.total(inputs)+Profile.total(outputs),Profile.capacity(device,definition)],WorkbenchStyle.PIPE))
	elif def_id == "gas_pump_1":
		var vent := LayoutData.vent_at(layout,dims)
		overview.add_child(Profile.fact("气矿","未覆盖" if vent.is_empty() else Profile.item_name(items,str(vent.itemId)),WorkbenchStyle.PIPE))
	elif not Profile.extractor(def_id).is_empty():
		var assigned: Dictionary = device.get("portItems",{}) as Dictionary
		var fallback := "item_liquid_water" if def_id.begins_with("pump_") else "随矿脉"
		overview.add_child(Profile.fact("采集物料",Profile.item_name(items,str(assigned.get("o0",fallback))),WorkbenchStyle.PIPE))
	elif (definition.get("ports",[]) as Array).is_empty():
		overview.add_child(WorkbenchStyle.note(Profile.purpose(definition)))
	else:
		overview.add_child(Profile.fact("输入",Profile.ports(definition,"Input")))
		overview.add_child(Profile.fact("输出",Profile.ports(definition,"Output")))
	if Profile.supply(definition):
		var speed: Variant = device.get("supplyRatePerMin")
		overview.add_child(Profile.fact("设定供料","随资源配置" if speed == null else "%d / 分" % speed))
		_spin_field(advanced,"供料量 / 分",0 if speed == null else speed as int,100000,func(rate: int) -> void: field_updated.emit(id,"supplyRatePerMin",rate,true))
		advanced.add_child(WorkbenchStyle.ghost_button("恢复默认供料",field_updated.emit.bind(id,"supplyRatePerMin",null,true)))
	_toggle_field(advanced,"启用设备",enabled,func(active: bool) -> void: field_updated.emit(id,"enabled",active,true))
	overview.add_child(WorkbenchStyle.primary_button("查看设备详情   →",detail_requested.emit.bind(id)))
	_actions(overview)
	if _sections.size() == 4:
		_port_priorities(_sections[3],device,definition)
	if not snapshot.is_empty():
		_stock_values(_sections[2],"采样投入" if snapshot.has("atMs") else "终态投入",snapshot.get("inputs",{}) as Dictionary,items)
		_stock_values(_sections[2],"采样产出" if snapshot.has("atMs") else "终态产出",snapshot.get("outputs",{}) as Dictionary,items)
	_switch(mini(_tab,_sections.size()-1))
	var capacity: Variant = snapshot.get("capacity",device.get("bufferCapacity"))
	if capacity == null:
		capacity = Profile.capacity(device,definition)
	_spin_field(advanced, "缓存", 0 if capacity == null else capacity as int, 1000000,
		func(amount: int) -> void: field_updated.emit(id, "bufferCapacity", null if amount == 0 else amount, amount == 0))
	_toggle_field(advanced, "断电", device.get("powerOff", false) as bool,
		func(value: bool) -> void: field_updated.emit(id, "powerOff", value, false))
	_toggle_field(advanced, "需要激活", device.get("activationRequired", false) as bool,
		func(value: bool) -> void: field_updated.emit(id, "activationRequired", value, false))
	if definition.get("role") == "ExpandedReactor":
		_toggle_field(advanced, "全堵时清空", device.get("autoClear", true) as bool,
			func(value: bool) -> void: field_updated.emit(id, "autoClear", value, false))
	var chosen: Array = []
	for rec: Dictionary in Profile.observed(snapshot,recipes):
		chosen.append(rec.id)
	var needs: Array[String] = _recipe_materials(recipes, chosen, "inputs")
	var yields: Array[String] = _recipe_materials(recipes, chosen, "outputs")
	_stock_fields(_sections[2], "投入", id, "inputStock", inputs, needs, items)
	_stock_fields(_sections[2], "产出", id, "outputStock", outputs, yields, items)

func _port_priorities(wrapper: VBoxContainer, device: Dictionary, definition: Dictionary) -> void:
	var id := str(device.id)
	var config: Dictionary = device.portPriorities if device.get("portPriorities") is Dictionary else {}
	wrapper.add_child(WorkbenchStyle.note("1 最高，9 最低。同组轮转。"))
	wrapper.add_child(WorkbenchStyle.ghost_button("恢复组合默认值",field_updated.emit.bind(id,"portPriorities",null,true)))
	for port: Dictionary in LayoutData.records(definition.get("ports",[])):
		var row := HBoxContainer.new()
		var side := posmod(BoardGeometry.HEADINGS.find(str(port.side))+(device.rotation as int),4)
		var caption := WorkbenchStyle.label("%s  %s  %s" % ["入" if port.direction=="Input" else "出",["北","东","南","西"][side],port.id])
		caption.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		caption.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(caption)
		var choice := OptionButton.new()
		choice.add_item("自动")
		choice.set_item_disabled(0,true)
		for n: int in range(1,10):
			choice.add_item("组 %d" % n)
		choice.select((config.get(port.id,5) as int) if device.get("portPriorities") is Dictionary else 0)
		choice.item_selected.connect(func(n:int) -> void:
			var updated := config.duplicate()
			updated[port.id] = n
			field_updated.emit(id,"portPriorities",updated,true))
		row.add_child(choice)
		wrapper.add_child(row)

func _recipe_materials(recipes: Array[Dictionary], chosen: Array, field: String) -> Array[String]:
	var materials: Array[String] = []
	for recipe: Dictionary in recipes:
		if not chosen.has(recipe.get("id")):
			continue
		var values: Array[Dictionary] = LayoutData.records(recipe.get(field))
		if field == "inputs":
			values.clear()
			for group: Variant in recipe.get("inputs", []) as Array:
				values.append_array(LayoutData.records(group))
		for value: Dictionary in values:
			var key: String = value.get("item", "") as String
			if not key.is_empty() and not materials.has(key):
				materials.append(key)
	return materials

func _stock_values(parent: VBoxContainer, caption: String, quantities: Dictionary, items: Dictionary) -> void:
	if quantities.is_empty():
		return
	parent.add_child(WorkbenchStyle.label(caption, WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED))
	for item: Variant in quantities:
		var item_id: String = str(item)
		var material: Dictionary = items.get(item_id, {}) as Dictionary
		var row: HBoxContainer = HBoxContainer.new()
		var tex: Texture2D = GameAssets.item_icon(item_id)
		if tex != null:
			var ir: TextureRect = TextureRect.new()
			ir.texture = tex
			ir.custom_minimum_size = Vector2(36, 36)
			ir.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
			ir.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
			row.add_child(ir)
		var label := WorkbenchStyle.note("%s  × %s" % [material.get("name", item_id), quantities[item]])
		label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(label)
		parent.add_child(row)

func _stock_fields(parent: VBoxContainer, title: String, id: String, key: String, initial: Dictionary,
		relevant: Array[String], database: Dictionary) -> void:
	parent.add_child(WorkbenchStyle.label(title, WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED))
	var values: Dictionary = initial.duplicate()
	var identifiers: Array[String] = relevant.duplicate()
	for item: Variant in values:
		if item is String and not identifiers.has(item as String):
			identifiers.append(item as String)
	for item: String in identifiers:
		var material: Dictionary = database.get(item, {}) as Dictionary
		var display_name: String = material.get("name", item) as String
		_spin_field(parent, display_name, values.get(item, 0) as int, 50000,
			func(amount: int) -> void:
				if amount == 0:
					values.erase(item)
				else:
					values[item] = amount
				field_updated.emit(id, key, values.duplicate(), false)
		)
	var search: LineEdit = LineEdit.new()
	search.placeholder_text = "查找物料"
	parent.add_child(search)
	var suggestions: VBoxContainer = VBoxContainer.new()
	parent.add_child(suggestions)
	search.text_changed.connect(func(word: String) -> void:
		WorkbenchStyle.clear(suggestions)
		if word.strip_edges().is_empty():
			return
		for entry: Variant in database.values():
			var material: Dictionary = entry as Dictionary
			var item: String = material.get("id", "") as String
			var display_name: String = material.get("name", item) as String
			if material.get("medium") == null or identifiers.has(item) or not (word in display_name or word.to_lower() in item):
				continue
			suggestions.add_child(WorkbenchStyle.button(display_name, func() -> void:
				values[item] = 1
				field_updated.emit(id, key, values.duplicate(), true)
			))
			if suggestions.get_child_count() >= 6:
				break
	)

func _spin_field(parent: VBoxContainer, caption: String, value: int, maximum: int, on_change: Callable) -> void:
	var line: HBoxContainer = HBoxContainer.new()
	parent.add_child(line)
	var title: Label = WorkbenchStyle.label(caption, WorkbenchStyle.FONT_BODY)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	line.add_child(title)
	var entry: SpinBox = SpinBox.new()
	entry.min_value = 0
	entry.max_value = maximum
	entry.value = value
	entry.custom_minimum_size.x = 204
	entry.value_changed.connect(func(number: float) -> void: on_change.call(int(number)))
	line.add_child(entry)

func _toggle_field(parent: VBoxContainer, caption: String, value: bool, on_change: Callable) -> void:
	var toggle: CheckButton = CheckButton.new()
	toggle.focus_mode = Control.FOCUS_NONE
	toggle.text = caption
	toggle.button_pressed = value
	toggle.toggled.connect(on_change)
	parent.add_child(toggle)

func update_state(snapshot: Dictionary) -> void:
	if not is_instance_valid(_state_label):
		return
	var status := str(snapshot.get("status",""))
	var text := _status(status)
	if text.is_empty():
		text = "暂无采样" if snapshot.has("atMs") else "未仿真"
	_state_label.text = text if _enabled else "已停用"
	var tint := WorkbenchStyle.OK if status == "Running" else WorkbenchStyle.MUTED
	if status in ["OutputBlocked","PausedPower","PausedActivation"]:
		tint = WorkbenchStyle.ALERT
	_state_label.add_theme_color_override("font_color",tint if _enabled else WorkbenchStyle.MUTED)

static func _status(status: String) -> String:
	match status:
		"Idle": return "空闲"
		"Running": return "运行中"
		"MissingInput": return "缺料"
		"OutputBlocked": return "出料堵塞"
		"PausedPower": return "未通电"
		"PausedActivation": return "未激活"
		"AwaitingEvidence": return "待核"
		"Disabled": return "已停用"
		"Cleared": return "缓存已清空"
		_: return ""

# dense 帧供电与通道概览（游戏口径）。
func _dense_supply_row(dense: Dictionary) -> Control:
	var power: String = str(dense.get("powerStatus", ""))
	var blocked := false
	var working := false
	var channels: Dictionary = dense.get("channelRecipes", {}) as Dictionary
	for channel: Variant in channels:
		var info: Dictionary = channels.get(channel) as Dictionary
		if info.is_empty():
			continue
		if str(info.get("state", "")) == "waiting-output":
			blocked = true
		elif (info.get("progressSeconds", 0) as float) > 0.0:
			working = true
	var label: String
	var tone: Color = WorkbenchStyle.OK
	if power == "out-of-power-range":
		label = "供电范围外"
		tone = WorkbenchStyle.ALERT
	elif blocked:
		label = "输出被下游拒绝"
		tone = WorkbenchStyle.ALERT
	elif working:
		label = "加工中"
	else:
		label = "待机"
		tone = WorkbenchStyle.MUTED
	return Profile.fact("dense 状态", label, tone)


func display_vent(vent: Dictionary, save: Callable) -> void:
	WorkbenchStyle.clear(self)
	_state_label = null
	_title("气矿环境")
	var point := LayoutData.point(vent.at)
	add_child(Profile.fact("位置","(%d, %d)" % [point.x,point.y]))
	var gas := OptionButton.new()
	gas.add_item("息壤气")
	gas.add_item("惰气")
	gas.select(1 if vent.itemId == "item_gas_inert" else 0)
	add_child(gas)
	add_child(WorkbenchStyle.label("基础产量 / 分"))
	var rate := SpinBox.new()
	rate.max_value = 100000
	rate.value = vent.get("ratePerMin",20) as int
	add_child(rate)
	add_child(WorkbenchStyle.note("矿点独立于收集泵。移动或收纳泵不会改变矿点。",WorkbenchStyle.MUTED))
	add_child(WorkbenchStyle.primary_button("应用矿点设置",func() -> void:
		save.call("item_gas_inert" if gas.selected == 1 else "item_gas_xiranite",int(rate.value))
	))
