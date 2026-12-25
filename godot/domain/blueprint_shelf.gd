class_name BlueprintShelf
extends RefCounted

static func directory() -> String:
	var workspace: String = OS.get_environment("AIC_WORKBENCH_HOME")
	if workspace.is_empty():
		return ProjectSettings.globalize_path("user://blueprints")
	return workspace.path_join("blueprints")

static func entries() -> Array[Dictionary]:
	var available: Array[Dictionary] = []
	var shelf: DirAccess = DirAccess.open(directory())
	if shelf == null:
		return available
	for file: String in shelf.get_files():
		if file.get_extension() == "json":
			var path: String = directory().path_join(file)
			var layout: Dictionary = LayoutData.read(path)
			if layout.has("devices") and layout.has("routes"):
				available.append({"path": path, "layout": layout})
	return available

static func save(layout: Dictionary) -> bool:
	var location: String = directory()
	if DirAccess.make_dir_recursive_absolute(location) != OK:
		return false
	var filename: String = "blueprint-%s-%s.json" % [Time.get_unix_time_from_system() as int, Time.get_ticks_usec()]
	return write(location.path_join(filename), layout)

static func write(path: String, value: Dictionary) -> bool:
	var pending: String = "%s.%s.pending" % [path, OS.get_process_id()]
	var writer: FileAccess = FileAccess.open(pending, FileAccess.WRITE)
	if writer == null:
		return false
	writer.store_string(JSON.stringify(value, "  "))
	writer.flush()
	var success: bool = writer.get_error() == OK
	writer.close()
	if success and DirAccess.rename_absolute(pending, path) == OK:
		return true
	DirAccess.remove_absolute(pending)
	return false
