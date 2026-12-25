extends Window

const S = preload("res://ui/workbench_style.gd")
const MODEL = "res://data/shoudun.json"
const OP = "SimulateShoudunMessage"
var model: Dictionary = LayoutData.read(MODEL)
var bridge := LocalTransport.new()
var content := VBoxContainer.new()
var status := S.label("采用分时读数，水、酸和草粉持续供应，成品从零开始。", 32, S.PIPE)
var duration := SpinBox.new()
var run_button := S.primary_button("运行", simulate)
var result: Dictionary = {}
var scenario: int = 6
var selected: int = 0
var tabs: Array[Button] = []

func _ready() -> void:
	theme = S.theme_for_project()
	title = "武陵  /  首墩  ·  实机功能复刻"
	transient = true
	exclusive = true
	content_scale_size = Vector2i(1800, 1000)
	content_scale_mode = Window.CONTENT_SCALE_MODE_CANVAS_ITEMS
	content_scale_aspect = Window.CONTENT_SCALE_ASPECT_KEEP
	close_requested.connect(queue_free)
	add_child(bridge)
	bridge.received.connect(receive)
	var panel := PanelContainer.new()
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	panel.add_theme_stylebox_override("panel", S.modal_panel(S.ACCENT,24))
	add_child(panel)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 10)
	panel.add_child(column)
	var header := HBoxContainer.new()
	column.add_child(header)
	header.add_child(S.heading("首墩   /   混合灌装",44))
	header.add_child(S.spacer())
	var mode := OptionButton.new()
	mode.add_theme_font_size_override("font_size", 30)
	mode.get_popup().add_theme_font_size_override("font_size", 30)
	for item: String in ["三种瓶持续供料", "停止供酸", "停止供水", "仅用回收蓝铁瓶", "满仓 · 自动清空", "满仓 · 禁用清空", "现场原料余量"]:
		mode.add_item(item)
	mode.select(scenario)
	mode.item_selected.connect(change_scenario)
	header.add_child(mode)
	duration.min_value = 2
	duration.max_value = 2147483647
	duration.value = (model.request as Dictionary).get("seconds", 86400) as int
	duration.suffix = " 秒"
	duration.custom_minimum_size.x = 270
	duration.get_line_edit().add_theme_font_size_override("font_size", 30)
	header.add_child(duration)
	header.add_child(run_button)
	header.add_child(S.secondary_button("关闭", queue_free))
	column.add_child(status)
	var body := HBoxContainer.new()
	body.add_theme_constant_override("separation", 38)
	column.add_child(body)
	var plan := Control.new()
	plan.custom_minimum_size = Vector2(750,750)
	body.add_child(plan)
	plan.draw.connect(draw_plan.bind(plan))
	var right := VBoxContainer.new()
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	body.add_child(right)
	var bar := HBoxContainer.new()
	right.add_child(bar)
	for caption: String in ["工艺", "紫晶质", "赫铜", "蓝铁", "回仓", "原料"]:
		var btn := S.button(caption, show_tab.bind(tabs.size()))
		btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		tabs.append(btn)
		bar.add_child(btn)
	right.add_child(content)
	show_tab(0)
	popup_centered_ratio(0.94)

func block(plan: Control, rect: Rect2, color: Color, caption: String = "") -> void:
	plan.draw_rect(rect.grow(-1), color)
	if not caption.is_empty():
		plan.draw_string(S.sans_font(), rect.position + Vector2(0,rect.size.y/2+11), caption, HORIZONTAL_ALIGNMENT_CENTER, rect.size.x, 30, Color.WHITE)

func grid_rect(v: Array, offset: int) -> Rect2:
	return Rect2(number(v[offset])*15,number(v[offset+1])*15,number(v[offset+2])*15,number(v[offset+3])*15)

func draw_plan(plan: Control) -> void:
	plan.draw_rect(Rect2(0,0,750,750), Color("#091117"))
	for n: int in range(51):
		plan.draw_line(Vector2(0,n*15), Vector2(750,n*15), Color("#1b2832"))
		plan.draw_line(Vector2(n*15,0), Vector2(n*15,750), Color("#1b2832"))
	for line: Array in model.bus:
		block(plan, grid_rect(line,0), Color("#546571"))
	for v: Array in model.stations:
		block(plan, grid_rect(v,1), Color("#a66a26") if v[0]=="灌" else Color("#236777"), str(v[0]))
	var index := 0
	for bank: Array in model.banks:
		index += 1
		var tint := Color(["#72519b","#a45552","#34669f"][(index-1)/3] as String)
		block(plan,grid_rect(bank,2),tint,str(index))
		for i: int in range(3):
			for j: int in range(2):
				var delta := Vector2(i*45,j*60)
				if index in [3,7]:
					delta = Vector2(delta.y,delta.x)
				block(plan, Rect2(Vector2(number(bank[0]),number(bank[1]))*15+delta, Vector2(45,45)), tint.lightened(0.18))

func change_scenario(index: int) -> void:
	scenario = index
	result = {}
	status.text = "条件已更新，请重新运行。"
	show_tab(selected)

func simulate() -> void:
	var req: Dictionary = (model.request as Dictionary).duplicate(true)
	req.seconds = int(duration.value)
	req.acid = scenario != 1
	req.water = scenario != 2
	req.autoClear = scenario != 5
	if scenario == 6:
		req.stock = model.observedStock
		req.infinite = ["item_plant_grass_powder_1","item_plant_grass_powder_2"]
	if scenario in [4,5]:
		for group: Array in req.groups:
			for product: String in group:
				req.stock[product] = 90000
	if scenario == 3:
		for item: String in ["item_glass_bottle","item_copper_enr_bottle","item_iron_bottle"]:
			(req.infinite as Array).erase(item)
	run_button.disabled = true
	status.text = "正在按 2 秒生产周期计算 %s…" % LayoutData.duration(int(duration.value))
	bridge.fetch(OP, scenario, req)

func number(value: Variant) -> int:
	return value as int

func total(values: Dictionary) -> int:
	var count := 0
	for v: Variant in values.values():
		count += number(v)
	return count

func receive(_operation: String, revision: int, response: Dictionary, error: String) -> void:
	run_button.disabled = false
	if revision != scenario:
		return
	if not error.is_empty():
		status.text = error
		return
	result = response
	var filled := total(result.filled as Dictionary)
	var blocked := number(result.blockedSeconds)
	var idle := number(result.seconds) - 2 * filled - blocked
	status.text = LayoutData.duration(number(result.seconds)) + "    灌装 %d 瓶    缺料 %d 秒    满仓受阻 %d 秒    仓外 %d 瓶    清除 %d 瓶" % [filled,idle,blocked,total(result.buffered as Dictionary),total(result.discarded as Dictionary)]
	show_tab(1)

func line(caption: String, tint: Color = S.TEXT) -> void:
	content.add_child(S.label(caption, 32, tint))

func show_tab(index: int) -> void:
	selected = index
	for i: int in range(tabs.size()):
		S.apply_tab_style(tabs[i],i == index)
	for child: Node in content.get_children():
		content.remove_child(child)
		child.queue_free()
	if index == 0:
		line("50 × 50  分区示意   /   灰色为武陵仓库存取线", S.PIPE)
		line("草 → 暗管    芽针、锦草溶液与清水混输")
		line("核 → 粉       赤铜块粉碎后回仓供双配方池")
		line("双 → 提       赤铜溶液分流，4 份提纯出赫铜溶液和酸")
		line("双 → 废       液化息壤与拆解出的污水生成两种废液")
		line("拆 → 仓       蓝铁瓶回收再用，塑形机现场空闲")
		line("灌 → 仓       单机轮换九种液体，最多每分钟 30 瓶")
		line("1–9  每组三对协议箱与一个扩容池", S.PIPE)
		line("先无线回仓，溢流汇入对应池。两种草液同时")
		line("堵塞才自动清空。优先级和周转时延为估算。")
		line("左图按俯瞰位置整理，省略逐格带管和供电。")
	elif index == 5:
		line("原料  /  各工序取用量（含外围池）", S.PIPE)
		var raw := {"item_glass_bottle":"紫晶质瓶","item_copper_enr_bottle":"赫铜瓶","item_iron_bottle":"蓝铁瓶","item_fbottle_iron_sewage":"瓶装污水","item_copper_nugget":"赤铜块","item_xiranite_powder":"息壤","item_plant_grass_powder_1":"锦草粉末","item_plant_grass_powder_2":"芽针粉末","item_liquid_water":"清水","item_liquid_acid":"外部沉积酸"}
		for item: String in raw:
			line("%s      %s" % [raw[item],"未运行" if result.is_empty() else str((result.used as Dictionary).get(item,0))])
	elif index == 4:
		line("每组  /  仓外瓶数  /  清除瓶数  /  清空次数", S.PIPE)
		for i: int in range(9):
			var held := 0
			var lost := 0
			if not result.is_empty():
				for item: String in model.request.groups[i]:
					held += number((result.buffered as Dictionary).get(item,0))
					lost += number((result.discarded as Dictionary).get(item,0))
			line("第 %d 组      %s" % [i+1, "未运行" if result.is_empty() else "%d 瓶         %d 瓶         %d 次" % [held,lost,number(result.clears[i])]])
	else:
		line("分组  /  内容物  /  当日灌装  /  期末在仓", S.PIPE)
		for i: int in range((index-1)*3,index*3):
			for item: String in model.request.groups[i]:
				var liquid := item.split("_",true,3)[3]
				var data := "未运行" if result.is_empty() else "灌装 %d     在仓 %d" % [number((result.filled as Dictionary).get(item,0)),number((result.stock as Dictionary).get(item,0))]
				line("%d     %s     ·     %s" % [i+1,str(model.liquids[liquid]),data])
		line("成品期初每种 %d 瓶，回仓不重复计产。" % (90000 if scenario in [4,5] else 0), S.PIPE)
	UiMotion.stagger_children(content)
