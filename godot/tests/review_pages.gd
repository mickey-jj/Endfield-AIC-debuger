extends SceneTree
const Workbench = preload("res://ui/workbench.gd")
var e: Workbench
var folder: String = OS.get_environment("AIC_SHOTS")
var screen := SubViewport.new()

func _initialize() -> void:
	if folder.is_empty():
		folder = ProjectSettings.globalize_path("user://review")
	DirAccess.make_dir_recursive_absolute(folder)
	_run.call_deferred()

func shot(key: String, panel: Control) -> void:
	for i: int in range(5):
		await process_frame
	await RenderingServer.frame_post_draw
	print(key, " ", panel.get_global_rect())
	if not Rect2(Vector2.ZERO,Vector2(screen.size)).encloses(panel.get_global_rect()):
		print("OUTSIDE ",key)
	inspect_layout(panel,key)
	if screen.get_texture().get_image().save_png(folder.path_join(key+".png")) != OK:
		push_error("Screenshot write failed: "+key)

func inspect_layout(node: Control, key: String) -> void:
	if not node.is_visible_in_tree() or node is ScrollContainer or node is SpinBox or node is LineEdit or node is TextEdit:
		return
	var siblings: Array[Control] = []
	for child: Node in node.get_children():
		if not child is Control or not (child as Control).visible:
			continue
		var ctrl := child as Control
		if node is Container:
			for other: Control in siblings:
				if other.get_global_rect().intersection(ctrl.get_global_rect()).get_area() > 1.0:
					print("OVERLAP ",key," ",ctrl.get_path())
			siblings.append(ctrl)
			if not node.get_global_rect().grow(2).encloses(ctrl.get_global_rect()):
				print("SPILL ",key," ",ctrl.get_path())
		if ctrl is Label:
			var label := ctrl as Label
			if label.get_visible_line_count() < label.get_line_count():
				print("TRIM ",key," ",label.text)
		inspect_layout(ctrl,key)

func _run() -> void:
	UiMotion.animations_enabled = false
	screen.size = Vector2i(1920,1080)
	screen.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	root.add_child(screen)
	e = (load("res://main.tscn") as PackedScene).instantiate() as Workbench
	e._ui_settings["show_splash"] = false
	e._ui_settings["enable_animations"] = false
	screen.add_child(e)
	UiMotion.animations_enabled = false
	while e._workspace.is_empty() or e._presets_catalog.is_empty():
		await process_frame
	var targets: Array[String] = ["furnance_1","mix_pool_2","gas_pump_1","xiranite_oven_1"]
	if "--all" in OS.get_cmdline_user_args():
		for group: Array in DeviceCatalog.GROUP_IDS:
			for fid: String in group:
				if not fid in targets and e._definitions.has(fid):
					targets.append(fid)
	for target_def: String in targets:
		var preview_dev: Dictionary = LayoutData.new_device("preview-dev", target_def, Vector2i(10, 10), 0)
		if target_def == "furnance_1":
			preview_dev["inputStock"] = {"item_iron_ore": 50, "item_liquid_water": 50}
			preview_dev["outputStock"] = {"item_iron_nugget": 50}
		elif target_def == "mix_pool_2":
			preview_dev["inputStock"] = {"item_iron_powder": 50, "item_xiranite_powder": 50, "item_liquid_water": 12}
		elif target_def == "xiranite_oven_1":
			preview_dev["inputStock"] = {"item_iron_nugget": 9, "item_xiranite_powder": 6}
		var definition: Dictionary = e._definitions.get(target_def, {}) as Dictionary
		var recs: Array[Dictionary] = LayoutData.records(e._recipes.get(target_def, []))
		if not recs.is_empty():
			preview_dev["recipeIds"] = [recs[0].get("id")]
			if target_def == "mix_pool_2" and recs.size() > 1:
				preview_dev["recipeIds"] = [recs[0].get("id"), recs[1].get("id")]
		var preview_layout := e._layout.duplicate()
		if target_def == "gas_pump_1":
			preview_dev["at"] = LayoutData.json_cell(Vector2i(-5,5))
			preview_layout["resourceNodes"] = [LayoutData.gas_node("sample-vent",Vector2i(-4,6),"item_gas_inert",20)]
		e._detail_page.display(preview_dev, definition, recs, {}, e._items, preview_layout, e._definitions)
		if target_def == "furnance_1":
			e._detail_page._toggle_fluid_mode()
		e._detail_overlay.show()

		await shot(target_def,e._detail_page)
		if target_def == "furnance_1":
			e._detail_page._toggle_fluid_mode()
			await shot("solid",e._detail_page)
			e._detail_page._show_section(1)
			await shot("stock",e._detail_page)
			e._detail_page._turn_section(1)
			await shot("output",e._detail_page)
		if target_def == "mix_pool_2":
			e._detail_page._show_section(2)
			await shot("filter",e._detail_page)
		if "--all" in OS.get_cmdline_user_args():
			e._detail_overlay.hide()
			e._inspector_frame.show()
			e._inspector.display(preview_dev,definition,recs,{},e._items,{},1,[],preview_layout)
			await shot("inspect-"+target_def,e._inspector_frame)
			e._inspector_frame.hide()
	e._open_device_detail("waste-tank")
	await shot("tank",e._detail_page)
	e._close_all_overlays()
	for dev: Dictionary in LayoutData.records(e._layout.get("devices",[])):
		e._selection.assign([str(dev.id)])
		e._sync_board()
		await shot("side-"+str(dev.definition),e._inspector_frame)
		if dev.id == "waste-tank":
			for i: int in [1,2,3]:
				e._inspector._switch(i)
				await shot("panel%d" % i,e._inspector_frame)
	e._selection.clear()
	e._sync_board()
	e._close_all_overlays()
	if "--detail" in OS.get_cmdline_user_args():
		quit()
		return
	for i: int in range(2):
		e._open_tech_lab(i)
		var count := e._tech_page._list_box.get_child_count() if "--all" in OS.get_cmdline_user_args() else 1
		for k: int in range(count):
			(e._tech_page._list_box.get_child(k) as Button).pressed.emit()
			for j: int in range(3):
				e._tech_page._sub_btns[j].pressed.emit()
				await shot("tech%d-%d-%d" % [i,k,j],e._tech_page)
	e._toggle_guide()
	for i: int in range(5):
		e._guide_page._go(i)
		await shot("guide%d" % i,e._guide_page)
	e._toggle_settings()
	for i: int in range(2):
		e._settings_page._tab_buttons[i].pressed.emit()
		await shot("settings%d" % i,e._settings_page)
	e._open_base_config()
	for i: int in range(3):
		e._base_config_page._tab_btns[i].pressed.emit()
		await shot("base%d" % i,e._base_config_page)
	e._close_all_overlays()
	e._open_blueprints(false)
	await shot("drawer",e._blueprints)
	e._open_studio(e._layout)
	await shot("studio",e._studio_page)
	e._studio_page._toggle_json()
	await shot("json",e._studio_page)
	e._open_industrial()
	await shot("industrial",e._industrial_page)
	if "--all" in OS.get_cmdline_user_args():
		for page: int in range(1,ceili(e._industrial_page._entries.size()/float(e._industrial_page.PAGE))):
			e._industrial_page._flip(1)
			await shot("public%d" % page,e._industrial_page)
	e._close_all_overlays()
	e._toggle_catalog()
	await shot("catalog",e._catalog_panel)
	for idx: int in range(4):
		e._catalog_panel._cat_buttons[idx].pressed.emit()
		await shot("cat%d" % idx,e._catalog_panel)
	e._catalog_panel.set_target_slot(1)
	await shot("slot",e._catalog_panel)
	var cfg := e._ui_settings.duplicate()
	cfg["bottom_build_bar"] = false
	e._apply_settings(cfg)
	await shot("left",e._catalog_panel)
	cfg["bottom_build_bar"] = true
	e._apply_settings(cfg)
	UiMotion.animations_enabled = false
	e._toggle_catalog()
	e._compliance_dialog.display([{"message":"传送带与设备占地重叠，请调整连接位置。","element":"waste-tank"}])
	e._compliance_overlay.show()
	await shot("compliance",e._compliance_dialog)
	e._close_all_overlays()
	e._selection.clear()
	for dev: Dictionary in LayoutData.records(e._layout.get("devices",[])):
		e._selection.append(str(dev.id))
	e._analyse_selection()
	await e._transport.received
	await shot("selection",e._selection_page)
	e._selection_page._render_rows(1)
	await shot("selection2",e._selection_page)
	e._close_all_overlays()
	e._selection.clear()
	e._simulate_workspace()
	while e._running:
		await process_frame
	for i: int in range(4):
		e._open_workspace_overview(i)
		await shot("report%d" % i,e._workspace_page)
		if e._workspace_page._pager_row.visible:
			e._workspace_page._next_btn.pressed.emit()
			await shot("report%d-more" % i,e._workspace_page)
	e._close_all_overlays()
	e._toggle_brief()
	await shot("brief",e._brief)
	e._close_all_overlays()
	e._timeline.value = 5.5
	e._open_device_detail("refinery-a")
	await shot("sample",e._detail_page)
	e._detail_page._show_section(1)
	await shot("sample-stock",e._detail_page)
	e._close_all_overlays()
	var sh := preload("res://ui/shoudun.gd").new()
	sh.visible = false
	screen.gui_embed_subwindows = true
	screen.add_child(sh)
	sh.size = Vector2i(1800,1000)
	sh.position = Vector2i(60,40)
	sh.run_button.pressed.emit()
	while sh.run_button.disabled:
		await process_frame
	for i: int in range(6):
		sh.show_tab(i)
		await shot("shoudun%d" % i, sh.content)
	sh.queue_free()
	print("PAGE_REVIEW_COMPLETE")
	quit()
