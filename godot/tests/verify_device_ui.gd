extends SceneTree
const Workbench = preload("res://ui/workbench.gd")

func _initialize() -> void:
	run.call_deferred()

func run() -> void:
	var e := (load("res://main.tscn") as PackedScene).instantiate() as Workbench
	e._ui_settings["enable_animations"] = false
	e._ui_settings["show_splash"] = false
	root.add_child(e)
	var deadline := Time.get_ticks_msec()+80000
	while e._workspace.is_empty() and Time.get_ticks_msec()<deadline:
		await process_frame
	var bases := LayoutData.records(e._workspace.bases)
	print("BASES ",bases.size())
	assert(bases.size()==7)
	for base: Dictionary in bases:
		e._switch_base(str(base.id))
		assert(e._active_base_id == base.id)
		print(base.name)
	e._toggle_region()
	print("VALLEY ",LayoutData.records(e._workspace.bases).size())
	assert(LayoutData.records(e._workspace.bases).size()==4)
	for base: Dictionary in LayoutData.records(e._workspace.bases):
		e._switch_base(str(base.id))
		assert(e._active_base_id==base.id)
	e._toggle_region()
	e._switch_base("wuling-core")
	e._toggle_settings()
	e._settings_page._tab_buttons[1].pressed.emit()
	var seconds := e._settings_page.find_child("CustomSeconds",true,false) as SpinBox
	seconds.value = 47
	assert(e._options.seconds == 47)
	e._close_all_overlays()
	e._simulate_workspace()
	while e._running and Time.get_ticks_msec()<deadline:
		await process_frame
	print("TRACE ",e._timeline.max_value," ",e._message.text)
	assert(e._timeline.max_value == 47)
	e._timeline.value = 5.5
	var sample := e._sample(e._trace(),5500)
	print("SAMPLE ",sample.keys())
	assert(sample.has("lineItems") and e._board.line_items==sample.lineItems)
	e._open_device_detail("refinery-a")
	var snap := e._device_at_cursor("refinery-a")
	assert(snap.progressMs == (sample.progressMs as Dictionary).get("refinery-a",{}))
	var p := e._detail_page._stage._progress
	print("REFINERY ",snap," progress ",p)
	await create_timer(0.35).timeout
	assert(e._timeline.value==5.5 and p==e._detail_page._stage._progress)
	assert(p==0.75 and snap.capacity==50)
	var before: Dictionary = (e._device("refinery-a").inputStock as Dictionary).duplicate()
	var mode := e._detail_page._recipe_bar.get_child(0) as OptionButton
	assert(mode.item_count>=3)
	var liquid := -1
	for i: int in range(mode.item_count):
		if mode.get_item_text(i) == "液体模式":
			liquid = i
	assert(liquid>=0)
	mode.item_selected.emit(liquid)
	var phases := e._detail_page._input_phases()
	assert("液态" in phases and "固态" in phases and "气态" not in phases)
	e._detail_page._inject_item("item_gas_inert",1)
	assert(e._device("refinery-a").inputStock == before)
	assert((e._device("refinery-a").recipeIds as Array).is_empty())
	e._close_all_overlays()
	e._workspace = {}
	var layout := LayoutData.fresh(e._layout)
	var bus := LayoutData.new_device("bus","log_hongs_bus",Vector2i(4,4),0)
	e._set_layout(LayoutData.replace(layout,"devices",bus),[])
	assert(e._auto_bus_rotation("unloader_1",Vector2i(2,12))==2)
	assert(e._auto_bus_rotation("unloader_1",Vector2i(1,12))==-1)
	e._set_layout(layout,[])
	e._cycle_resource_tool()
	e._place_at(Vector2i(-2,8))
	assert(LayoutData.records(e._layout.devices).is_empty())
	e._place_at(Vector2i(-5,8))
	var pump := LayoutData.records(e._layout.devices)[0]
	var vent := LayoutData.records(e._layout.resourceNodes)[0]
	assert((pump.portItems as Dictionary).is_empty())
	e._inspect_vent(str(vent.id))
	var gas := e._inspector.find_children("*","OptionButton",true,false)[0] as OptionButton
	gas.select(1)
	for node: Node in e._inspector.find_children("*","Button",true,false):
		if (node as Button).text=="应用矿点设置":
			(node as Button).pressed.emit()
			break
	vent = LayoutData.records(e._layout.resourceNodes)[0]
	assert(vent.itemId=="item_gas_inert")
	e._open_device_detail(str(pump.id))
	var rate := e._detail_page.find_child("GasRate",true,false) as SpinBox
	var slider := e._detail_page.find_child("GasSlider",true,false) as HSlider
	rate.value = 63
	assert(slider.value == 63)
	slider.value = 75
	assert(e._device(str(pump.id)).supplyRatePerMin == 75 and rate.value==75)
	e._close_all_overlays()
	e._place("gas_storager_1")
	e._place_at(Vector2i(2,8))
	var tank := LayoutData.records(e._layout.devices)[1]
	e._begin_tool(Workbench.Mode.PIPE)
	var out := BoardGeometry.ports(pump,e._definitions.gas_pump_1 as Dictionary)[0]
	var into := BoardGeometry.ports(tank,e._definitions.gas_storager_1 as Dictionary)[0]
	for port: Dictionary in [out,into]:
		e._wire_clicked(port.cell as Vector2i,e._board.pixel(BoardGeometry.point_for(port)))
	assert(LayoutData.records(e._layout.routes).size()==1)
	print("GAS ",e._layout.routes)
	e._simulate()
	while e._running and Time.get_ticks_msec()<deadline:
		await process_frame
	print("PUMP SIM ",e._trace().get("lines",[]))
	assert(not e._trace().is_empty())
	var received := e._device_at_cursor(str(tank.id))
	print("TANK ",received)
	assert((received.outputs as Dictionary).get("item_gas_inert")==58)
	assert((LayoutData.records(e._trace().lines)[0].moved as int)>0)
	e._begin_tool(Workbench.Mode.SELECT)
	e._open_device_detail(str(tank.id))
	e._detail_page._inject_item("item_gas_inert",20)
	e._detail_page._take("inputStock","item_gas_inert",10)
	assert((e._device(str(tank.id)).inputStock as Dictionary).get("item_gas_inert")==10)
	e._detail_page._take("inputStock","item_gas_inert",0)
	assert((e._device(str(tank.id)).inputStock as Dictionary).is_empty())
	e._close_all_overlays()
	e._selection.assign([str(pump.id)])
	e._stow()
	assert(LayoutData.records(e._layout.resourceNodes).size()==1)
	e._place("gas_pump_1")
	e._place_at(Vector2i(-5,15))
	var fresh := LayoutData.records(e._layout.devices)[-1]
	assert(LayoutData.records(e._layout.resourceNodes).size()==1)
	assert(LayoutData.vent_at(e._layout,Rect2i(LayoutData.point(fresh.at),Vector2i(3,3))).is_empty())
	var old := LayoutData.new_device("legacy","gas_pump_1",Vector2i(-5,25),0)
	old["portItems"] = {"o0":"item_gas_xiranite"}
	var upgraded := LayoutData.upgrade_gas(LayoutData.replace(e._layout,"devices",old))
	assert(LayoutData.records(LayoutData.upgrade_gas(upgraded).resourceNodes).size()==2)
	print("DEVICE_UI_PASSED")
	quit()
