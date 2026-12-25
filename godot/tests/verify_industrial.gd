extends SceneTree

const Workbench = preload("res://ui/workbench.gd")
const Doc := preload("res://domain/industrial_document.gd")
const Page := preload("res://ui/industrial_page.gd")

func _initialize() -> void:
	call_deferred("_test")

func _test() -> void:
	var editor := (load("res://main.tscn") as PackedScene).instantiate() as Workbench
	editor._ui_settings["show_splash"] = false
	editor._ui_settings["enable_animations"] = false
	root.add_child(editor)
	var deadline := Time.get_ticks_msec() + 40000
	while editor._workspace.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	var page: Page = editor._industrial_page
	var labels := editor._definitions.duplicate()
	labels.merge(editor._items)
	var original := editor._layout.duplicate(true)
	var imported := LayoutData.read("res://industrial/blueprints/getting-started-tutorial.json")
	imported["schemaVersion"] = 6
	var order: Array = imported["entityOrder"]
	order.append("stale-test-id")
	var first_id := str(order[0])
	var first_entity: Dictionary = imported.entities[first_id]
	first_entity["gridPoint"] = first_entity["position"]
	first_entity.erase("position")
	first_entity.erase("id")
	imported["testMetadata"] = "preserved"
	var import_path := "user://aic-qa-schema6-%d.json" % OS.get_process_id()
	assert(BlueprintShelf.write(import_path,imported))
	editor._file_action = Workbench.FileAction.IMPORT
	editor._file_selected(import_path)
	var import_deadline := Time.get_ticks_msec()+20000
	while not editor._industrial_overlay.visible and Time.get_ticks_msec()<import_deadline:
		await process_frame
	DirAccess.remove_absolute(ProjectSettings.globalize_path(import_path))
	assert(editor._industrial_overlay.visible)
	assert(page._data.get("schemaVersion") == 7)
	assert(page._data.get("testMetadata") == "preserved")
	assert(not (page._data.entityOrder as Array).has("stale-test-id"))
	var loaded: Dictionary = page._data.entities[first_id]
	assert(loaded.has("position") and loaded.get("id")==first_id)
	assert(editor._layout == original)
	print("SCALA_BLUEPRINT_IMPORT_PASSED")
	await process_frame
	await process_frame
	print("HEADER ", editor._run_button.get_global_rect().end, " viewport ",root.get_visible_rect().size)
	editor._selection.assign([str(editor._layout.devices[0].id)])
	editor._test_key(KEY_DELETE)
	assert(editor._layout == original)
	assert(editor._industrial_overlay.visible)
	var count := 0
	for entry: Dictionary in Doc.library():
		var bp := LayoutData.read(str(entry.path))
		var problem := Doc.issue(bp)
		if not problem.is_empty():
			push_error(str(entry.path) + " " + problem)
			quit(1)
			return
		var projection := Doc.project(bp,labels)
		if not (projection.unknown as Array).is_empty() or (projection.shapes as Dictionary).size() != (bp.entities as Dictionary).size():
			push_error("missing geometry " + str(entry.path) + " " + str(projection.unknown))
			quit(2)
			return
		count += 1
	print("DOCS ",count)
	var test := LayoutData.read("res://industrial/fixtures/converger-priority/1-5-9.schema7.json")
	page._load(-1,test)
	page._pick("log_converger:2")
	page._turn(1)
	page._seconds.value = 40
	page.run_simulation()
	await page._transport.received
	if page._response.is_empty():
		push_error(page._status.text)
		quit(3)
		return
	if page._response.get("implementation") != "scala":
		push_error("Expected Scala industrial kernel")
		quit(9)
		return
	var first: Array = page._response.hashes
	page._priority("log_converger:2","item_input:in_n",9)
	page._priority("log_converger:2","item_input:in_e",1)
	page.run_simulation()
	await page._transport.received
	if page._response.is_empty() or first == page._response.hashes or test.entities["log_converger:2"].config.portPriorityGroups["item_input:in_n"] != 1:
		push_error("Priority edit failed " + page._status.text)
		quit(4)
		return
	print("PRIORITY_CHANGED ",page._status.text)
	page._load(-1,LayoutData.read("res://industrial/blueprints/v1.7-bio-wuling-old-dam.json"))
	page._seconds.value = 10
	page.run_simulation()
	await page._transport.received
	if not page._status.text.contains("没有运输"):
		push_error("Zero transfers require a visible explanation")
		quit(6)
		return
	print("NO_TRANSFER ",page._status.text)
	var dam_topology: Dictionary = page._response.get("nativeTopology", {})
	if dam_topology.get("physicalConnectionCount") != 1454:
		push_error("Unexpected Scala dam topology " + str(page._response.get("nativeTopology")))
		quit(7)
		return
	page._load(-1,LayoutData.read("res://industrial/blueprints/v1.7-wuling-ultimate-protocol-core.json"))
	page.run_simulation()
	await page._transport.received
	if page._response.get("runtimeCount") != 2503 or page._response.get("transfers") != 221029:
		push_error("Complex blueprint failed " + page._status.text)
		quit(5)
		return
	var topology: Dictionary = page._response.get("nativeTopology", {})
	if topology.get("physicalConnectionCount") != 2510 or topology.get("runtimeNodeCount", 0) < 4969 or topology.get("transferEdgeCount", 0) < 2575:
		push_error("Unexpected Scala core topology " + str(topology))
		quit(8)
		return
	print("SCALA_TOPOLOGY_PASSED ",topology)
	for id: String in page._data.entityOrder:
		if not str(page._data.entities[id].definitionId).ends_with("_1x1"):
			page._pick(id)
			page._turn(1)
	await process_frame
	print("INDUSTRIAL_UI_PASSED ",page._status.text,"  page ",page.size," map ",page._map.size)
	page.close()
	assert(editor._layout == original)
	editor.queue_free()
	await process_frame
	quit(0)
