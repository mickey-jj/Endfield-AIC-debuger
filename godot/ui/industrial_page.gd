extends PanelContainer

const Doc := preload("res://domain/industrial_document.gd")
const MapView := preload("res://ui/industrial_map.gd")
const S = preload("res://ui/workbench_style.gd")
const Request = preload("res://apis/simulation/simulate_industrial_request.gd")
const PAGE := 5
signal dismissed
var _transport := LocalTransport.new()
var _entries: Array[Dictionary] = []
var _catalog := {}
var _registry := {}
var _data := {}
var _projection := {}
var _response := {}
var _map := MapView.new()
var _list := VBoxContainer.new()
var _info := VBoxContainer.new()
var _title := Label.new()
var _status := Label.new()
var _page_label := Label.new()
var _seconds := SpinBox.new()
var _run := Button.new()
var _revision := 0
var _pending := -1
var _page := 0
var _index := -1
var _key := ""
var _detail := 0
var _dirty := false
var _confirm := ConfirmationDialog.new()
var _after: Callable

func _ready() -> void:
	custom_minimum_size = Vector2(1810,970)
	add_theme_stylebox_override("panel",S.modal_panel(S.ACCENT,22))
	add_child(_transport)
	_transport.received.connect(_receive)
	add_child(_confirm)
	_confirm.dialog_text = "当前副本尚未保存，放弃修改并继续？"
	_confirm.get_label().add_theme_font_size_override("font_size",30)
	_confirm.confirmed.connect(func() -> void:
		_dirty = false
		_after.call())
	var body := VBoxContainer.new()
	add_child(body)
	var bar := HBoxContainer.new()
	body.add_child(bar)
	bar.add_child(S.heading("公开蓝图"))
	bar.add_child(S.spacer())
	bar.add_child(S.label("从初始状态运行至",30,S.MUTED))
	_seconds.min_value = 1
	_seconds.max_value = 536870911
	_seconds.get_line_edit().add_theme_font_size_override("font_size", 30)
	_seconds.get_line_edit().select_all_on_focus = true
	_seconds.value = 210
	_seconds.suffix = " 秒"
	_seconds.custom_minimum_size.x = 252
	bar.add_child(_seconds)
	_run = S.primary_button("运行仿真",run_simulation)
	bar.add_child(_run)
	bar.add_child(S.secondary_button("保存副本",_save))
	bar.add_child(S.ghost_button("返回工作台",close))
	var panes := HBoxContainer.new()
	panes.size_flags_vertical = Control.SIZE_EXPAND_FILL
	panes.add_theme_constant_override("separation",18)
	body.add_child(panes)
	var left := VBoxContainer.new()
	left.custom_minimum_size.x = 405
	panes.add_child(left)
	left.add_child(S.label("01   选择产线",30,S.ACCENT))
	left.add_child(_list)
	left.add_child(S.spacer())
	var nav := HBoxContainer.new()
	left.add_child(nav)
	nav.add_child(S.secondary_button("上一页",_flip.bind(-1)))
	_page_label = S.label("")
	_page_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_page_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	nav.add_child(_page_label)
	nav.add_child(S.secondary_button("下一页",_flip.bind(1)))
	var main := VBoxContainer.new()
	main.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	panes.add_child(main)
	_title = S.label("",32,S.TEXT)
	_title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	main.add_child(_title)
	_map.size_flags_vertical = Control.SIZE_EXPAND_FILL
	main.add_child(_map)
	_map.picked.connect(_pick)
	var legend := HBoxContainer.new()
	main.add_child(legend)
	legend.add_child(S.label("传送带",30,S.BELT))
	legend.add_child(S.label("管道",30,S.PIPE))
	legend.add_child(S.spacer())
	legend.add_child(S.label("滚轮缩放  ·  拖动画布",30,S.MUTED))
	legend.add_child(S.ghost_button("全图",_map.fit))
	var right := VBoxContainer.new()
	right.custom_minimum_size.x = 505
	panes.add_child(right)
	right.add_child(S.label("02   点选设备查看状态",30,S.ACCENT))
	right.add_child(_info)
	right.add_child(S.spacer())
	var tabs := HBoxContainer.new()
	right.add_child(tabs)
	tabs.add_child(S.secondary_button("上一页",_turn.bind(-1)))
	tabs.add_child(S.secondary_button("下一页",_turn.bind(1)))
	tabs.add_child(S.ghost_button("产线概览",_pick.bind("")))
	_status = S.label("",30,S.MUTED)
	_status.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	body.add_child(_status)

func display(catalog: Dictionary, imported: Dictionary = {}) -> void:
	_catalog = catalog
	_registry = LayoutData.read(Doc.ROOT + "registry.json")
	if _entries.is_empty():
		_entries = Doc.library()
		DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("user://industrial"))
		for file: String in DirAccess.get_files_at("user://industrial"):
			if file.ends_with(".json"):
				_entries.push_front({"group":"我的副本","path":"user://industrial/" + file})
		for entry: Dictionary in _entries:
			entry["title"] = LayoutData.read(str(entry.path)).get("name","未命名")
	if not imported.is_empty():
		_load(-1,imported)
	elif _data.is_empty():
		_choose(0)
	_list_page()

func _guard(next: Callable) -> void:
	if _dirty:
		_after = next
		_confirm.popup_centered()
	else:
		next.call()

func close() -> void:
	_guard(func() -> void:
		_data = {}
		_revision += 1
		dismissed.emit())

func _flip(delta: int) -> void:
	_page = posmod(_page + delta,ceili(_entries.size() / float(PAGE)))
	_list_page()

func _list_page() -> void:
	S.clear(_list)
	_page_label.text = "%d / %d" % [_page+1,ceili(_entries.size()/float(PAGE))]
	for i: int in range(_page*PAGE,mini((_page+1)*PAGE,_entries.size())):
		var entry: Dictionary = _entries[i]
		var label := S.label(str(entry.group),30,S.MUTED)
		label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		_list.add_child(label)
		var button := S.button(str(entry.title),_guard.bind(_choose.bind(i)))
		button.clip_text = true
		button.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		button.tooltip_text = str(entry.title)
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		S.apply_segment_style(button,i==_index)
		_list.add_child(button)
	UiMotion.stagger_children(_list)

func _choose(index: int) -> void:
	_load(index,LayoutData.read(str(_entries[index].path)))

func _load(index: int, data: Dictionary) -> void:
	var error := Doc.issue(data)
	if not error.is_empty():
		_status.text = error
		return
	_revision += 1
	_dirty = false
	_index = index
	_data = data.duplicate(true)
	_response = {}
	_projection = Doc.project(_data,_catalog)
	_map.display(_data,_projection)
	_title.text = str(_data.get("name","未命名"))
	_title.tooltip_text = _title.text
	_seconds.value = 120 if index >= 0 and _entries[index].group == "物流规则" else 210
	_status.text = "原图保留在图库。选择运行时长，再点击运行仿真。"
	_pick("")
	_list_page()

func _save() -> void:
	if _data.is_empty():
		return
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("user://industrial"))
	var path := "user://industrial/%d-%d.json" % [int(Time.get_unix_time_from_system()),Time.get_ticks_msec()]
	var file := FileAccess.open(path,FileAccess.WRITE)
	if file == null:
		_status.text = "副本写入失败"
		return
	file.store_string(JSON.stringify(_data,"",false,true))
	file.close()
	if not Doc.issue(LayoutData.read(path)).is_empty():
		_status.text = "副本未通过回读检查"
		return
	_entries.push_front({"title":_title.text,"group":"我的副本","path":path})
	_page = 0
	_index = 0
	_dirty = false
	_list_page()
	_status.text = "已保存  " + ProjectSettings.globalize_path(path)

func run_simulation() -> void:
	if _pending >= 0 or _data.is_empty():
		return
	_pending = _revision
	_run.disabled = true
	_status.text = "正在逐拍结算  ·  %s 个实体  ·  %d 秒" % [(_data.entityOrder as Array).size(),int(_seconds.value)]
	Request.send(_transport,_revision,_data,int(_seconds.value))

func _receive(_operation: String, token: int, result: Dictionary, error: String) -> void:
	if token != _pending:
		return
	_pending = -1
	_run.disabled = false
	if token != _revision:
		return
	if not error.is_empty() or result.get("revision") != token or not result.has("frame"):
		_status.text = error if not error.is_empty() else "结果无效"
		return
	_response = result
	_status.text = "%s 秒  ·  %d 个运行实体  ·  %d 次运输  ·  %d 个时刻  ·  %d 条诊断" % [result.frame.elapsedSimulationSeconds,result.runtimeCount,result.transfers,(result.get("frameCount", (result.hashes as Array).size()) as int),result.runtimeIssues+result.topologyIssues]
	if result.transfers == 0:
		_status.text = "截至 %s 秒没有运输。请检查仓库供料、端口连接和供电。原图的库存限制保持不变。" % result.frame.elapsedSimulationSeconds
	_detail = 0
	_render_info()

func _pick(key: String) -> void:
	_key = key
	_map.selected = key
	_map.queue_redraw()
	_detail = 0
	_render_info()

func _turn(delta: int) -> void:
	_detail += delta
	_render_info()

func _priority(key: String, port: String, value: int) -> void:
	var cfg: Dictionary = _data.entities[key].config
	var groups: Dictionary = (cfg.get("portPriorityGroups",{}) as Dictionary).duplicate() if cfg.get("customPortPriorityGroups",false) else {}
	if port.is_empty():
		cfg["customPortPriorityGroups"] = false
	else:
		groups[port] = value
		cfg["customPortPriorityGroups"] = true
		cfg["portPriorityGroups"] = groups
	_revision += 1
	_dirty = true
	_response = {}
	_status.text = "已修改副本的端口配置，请重新运行。"
	_render_info()

func _text(line: String, tint: Color = S.TEXT) -> void:
	var label := S.label(line,30,tint)
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	label.tooltip_text = line
	_info.add_child(label)

func _render_info() -> void:
	S.clear(_info)
	var lines: Array[String] = []
	var ports: Array = []
	if _key.is_empty():
		_text("产线概览",S.ACCENT)
		lines.append("实体数    %d" % (_data.entityOrder as Array).size())
		lines.append("运输格    %d" % _projection.lines)
		lines.append("槽位关联    %d" % (_data.slotLinks as Array).size())
		lines.append("占地    %d × %d" % [_projection.bounds.size.x,_projection.bounds.size.y])
		lines.append(str(_data.get("baseId","")))
		if not _response.is_empty():
			lines.append("需求功率    %s" % _response.frame.totalPowerDemand)
			lines.append("总运输次数    %d" % _response.transfers)
			var topology: Dictionary = _response.get("nativeTopology", {})
			if topology.has("error"):
				lines.append("Scala 拓扑未生成，已用兼容模式")
			elif topology.has("physicalConnectionCount"):
				lines.append("Scala 物理连接    %d" % topology.physicalConnectionCount)
				lines.append("运行节点    %d" % topology.runtimeNodeCount)
				lines.append("传输边    %d" % topology.transferEdgeCount)
			for issue: Dictionary in _response.issues:
				lines.append(str(issue.get("message",issue)))
		else:
			lines.append("点击设备查看初始配置")
			lines.append("运行后可查看库存、进度和供电")
	else:
		var e: Dictionary = _data.entities[_key]
		_text(str(_projection.shapes[_key].name),S.ACCENT)
		_text("第 %d 个放置  ·  (%d, %d)" % [(_data.entityOrder as Array).find(_key)+1,e.position.x,e.position.y],S.MUTED)
		ports = (_registry.get(e.definitionId,{}) as Dictionary).get("ports",[])
		if not _response.is_empty():
			var d: Dictionary = _response.frame.devices[_key]
			lines.append("时刻    %s 秒" % _response.frame.elapsedSimulationSeconds)
			lines.append("供电    " + str({"no-power-needed":"无需供电","in-power-range":"范围内","out-of-power-range":"范围外"}.get(str(d.powerStatus),"未指定")))
			for ch: Variant in (d.channelRecipes as Dictionary).values():
				if ch is Dictionary:
					lines.append(str((ch as Dictionary).get("recipeId","")))
					lines.append("%s / %s 秒    %s" % [ch.progressSeconds,ch.desiredSeconds,"运行" if ch.isProgressing else ("堵塞" if ch.state=="waiting-output" else "等待")])
			for slot: Dictionary in d.slotItems:
				var item: String = str(slot.get("itemType"))
				if e.definitionId == "unloader_1":
					lines.append("取货口    " + ("忽略库存" if slot.get("ignoreStock",false) else "受仓库库存限制"))
				lines.append("%s    %s    预留 %s" % [(_catalog.get(item,{}) as Dictionary).get("name",item if item != "Null" and item != "<null>" else "空槽"),slot.count,slot.reserved])
			for prop: String in ["deviceState","admissionCounters","cultivation"]:
				if d.get(prop) is Dictionary:
					for key: String in d[prop]:
						lines.append("%s   %s" % [key,str(d[prop][key])])
		lines.append("原始配置    " + _key)
		for prop: String in e.config:
			lines.append("%s    %s" % [prop,str(e.config[prop])])
	var pages := maxi(1,ceili(lines.size()/7.0))
	var total := pages + ceili(ports.size()/5.0)
	_detail = posmod(_detail,total)
	_text("%d / %d    %s" % [_detail+1,total,"端口优先级" if _detail >= pages else "详情"],S.MUTED)
	if _detail < pages:
		for line: String in lines.slice(_detail*7,_detail*7+7):
			_text(line)
		if not ports.is_empty():
			_info.add_child(S.secondary_button("配置端口优先级",_turn.bind(pages-_detail)))
	else:
		var cfg: Dictionary = _data.entities[_key].config
		var custom: bool = cfg.get("customPortPriorityGroups",false)
		_text("1 最高  ·  9 最低  ·  同组轮转")
		_info.add_child(S.secondary_button("恢复组合默认值" if custom else "当前使用组合默认值",_priority.bind(_key,"",5)))
		var offset := (_detail-pages)*5
		for port: Dictionary in ports.slice(offset,offset+5):
			var row := HBoxContainer.new()
			_info.add_child(row)
			var name_here := S.label(("入  " if port.type=="input" else "出  ") + str(port.id).get_slice(":",1))
			name_here.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			name_here.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
			row.add_child(name_here)
			var choice := OptionButton.new()
			choice.add_item("自动")
			choice.set_item_disabled(0,true)
			for n: int in range(1,10):
				choice.add_item("组 %d" % n)
			choice.select(((cfg.get("portPriorityGroups",{}) as Dictionary).get(port.id,5) as int) if custom else 0)
			choice.item_selected.connect(func(n:int) -> void: _priority(_key,str(port.id),n))
			row.add_child(choice)

