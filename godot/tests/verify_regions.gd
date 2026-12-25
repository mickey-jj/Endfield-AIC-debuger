extends SceneTree
## 用运行包真实验证地区切换、日级回放与故障定位。
const Workbench = preload("res://ui/workbench.gd")

func _initialize() -> void:
	_run.call_deferred()

func _run() -> void:
	var editor: Workbench = (load("res://main.tscn") as PackedScene).instantiate() as Workbench
	editor._ui_settings["show_splash"] = false
	editor._ui_settings["enable_animations"] = false
	root.add_child(editor)
	var deadline: int = Time.get_ticks_msec() + 100000
	while editor._workspace.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	assert(editor._layout.get("region") == "wuling")
	assert(editor._auto_bus_rotation("unloader_1", Vector2i(8, 4)) == 2)
	editor._open_device_detail("waste-tank")
	assert(editor._detail_page._qty_slider.max_value == 500.0)
	editor._close_all_overlays()
	editor._switch_base("wuling-old-dam")
	editor._open_device_detail("dam-tank")
	assert(editor._detail_page._qty_slider.max_value == 500.0)
	editor._close_all_overlays()
	editor._switch_base("wuling-core")
	editor._open_base_config()
	editor._base_config_page._tab_btns[1].pressed.emit()
	editor._close_all_overlays()
	editor._region_switch.pressed.emit()
	assert(editor._layout.get("region") == "valley4")
	assert(not LayoutData.records(editor._layout.get("busSegments")).is_empty())
	editor._apply_base_config("测试基地", 72, 70, 5, {"north": true, "west": true})
	editor._simulate()
	while editor._running and Time.get_ticks_msec() < deadline:
		await process_frame
	assert((editor._workspace_sim.get("globalProducedPerMin", {}) as Dictionary).has("item_iron_nugget"))
	editor._set_work_phase(0)
	editor._region_switch.pressed.emit()
	assert(editor._layout.get("width") == 80 and editor._active_base_id == "wuling-core")
	editor._settings_page.open_with(editor._ui_settings)
	editor._settings_page._tab_buttons[1].pressed.emit()
	for child: Node in editor._settings_page.find_children("*", "Button", true, false):
		var button: Button = child as Button
		if button.text == "3天":
			button.pressed.emit()
			break
	assert(editor._options["seconds"] == 259200)
	editor._run_button.pressed.emit()
	while editor._running and Time.get_ticks_msec() < deadline:
		await process_frame
	assert(editor._timeline.max_value == 259200.0)
	assert(editor._trace().get("clockMs") == 259200000)
	editor._toggle_brief()
	editor._timeline.value = 43200.0
	assert(editor._brief._chart.seconds == 259200)
	assert(editor._brief._chart.clock == 43200.0)
	print("CURSOR ", editor._brief._stats.text)
	editor._toggle_brief()
	for tab: int in range(4):
		editor._open_workspace_overview(tab)
		await process_frame
		await process_frame
		print("PANEL ", tab, " ", editor._workspace_page.size)
		assert(editor._workspace_page.size.y <= 1080 and editor._workspace_page.size.x <= 1920)
	editor._workspace_page._period = 3
	var samples: Array[Dictionary] = LayoutData.records(editor._workspace_sim.get("warehouseTimeline"))
	var second_day: Dictionary = editor._workspace_page._amounts(samples, "produced", "globalProducedPerMin")
	assert(second_day.get("item_iron_nugget") == 0)
	editor._close_all_overlays()
	editor._switch_base("wuling-tianwangping")
	assert(editor._layout.get("width") == 50 and editor._trace().get("clockMs") == 259200000)
	editor._jump_workspace_bottleneck("wuling-core", "reactor-a", 3600.5)
	assert(editor._timeline.value == 3600.5 and editor._selection.has("reactor-a"))
	editor._toggle_region()
	assert(editor._layout.get("width") == 72 and editor._trace().get("clockMs") == 30000)
	editor._toggle_region()
	assert(editor._trace().get("clockMs") == 259200000)
	editor._selection.assign(["unloader-ore", "refinery-a"])
	editor._analyse_selection()
	while not editor._selection_overlay.visible and Time.get_ticks_msec() < deadline:
		await process_frame
	assert(editor._selection_overlay.visible and not editor._selection_page._rows.is_empty())
	editor._close_all_overlays()
	editor._simulate_selection()
	while editor._running and Time.get_ticks_msec() < deadline:
		await process_frame
	assert(editor._isolated and editor._trace().get("clockMs") == 259200000)
	editor._open_analysis_view()
	assert(editor._brief_overlay.visible)
	editor._toggle_brief()
	editor._return_to_base.pressed.emit()
	assert(not editor._isolated and editor._trace().get("clockMs") == 259200000)
	assert(editor._selection.has("refinery-a"))
	print("REGIONAL_UI_PASSED")
	quit(0)
