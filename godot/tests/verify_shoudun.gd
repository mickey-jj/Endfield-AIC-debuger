extends SceneTree

const Page = preload("res://ui/shoudun.gd")

func _initialize() -> void:
	check.call_deferred()

func check() -> void:
	var page := Page.new()
	root.add_child(page)
	await process_frame
	assert(page.visible)
	page.run_button.pressed.emit()
	var deadline := Time.get_ticks_msec()+120000
	while page.run_button.disabled and Time.get_ticks_msec()<deadline:
		await process_frame
	print(page.status.text)
	if page.result.is_empty():
		quit(1)
		return
	assert((page.result.filled as Dictionary).size() == 27)
	for i: int in range(6):
		page.show_tab(i)
		await process_frame
		assert(page.content.get_child_count() >= 10)
	page.queue_free()
	await process_frame
	print("SHOUDUN_OK")
	quit()
