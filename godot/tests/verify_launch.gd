extends SceneTree
## 使用 run.ps1 的本地 Java 桥接环境运行，保留实际动画与加载时序。
const Workbench = preload("res://ui/workbench.gd")

func _initialize() -> void:
	_run.call_deferred()

func _run() -> void:
	var editor: Workbench = (load("res://main.tscn") as PackedScene).instantiate() as Workbench
	root.add_child(editor)
	var launch: SplashOverlay = editor._splash
	var deadline: int = Time.get_ticks_msec() + 35000
	while editor._workspace.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	await create_timer(0.65).timeout
	assert(launch.visible and launch._phase > 0.0 and not launch._actions[0].disabled)
	for button: Button in launch._actions:
		assert(button.modulate.a == 1.0 and launch.get_global_rect().encloses(button.get_global_rect()))
	launch._actions[0].pressed.emit()
	launch._actions[2].pressed.emit()
	await create_timer(0.25).timeout
	assert(not launch.visible and not editor._tech_overlay.visible)
	while editor._running and Time.get_ticks_msec() < deadline:
		await process_frame
	await create_timer(0.35).timeout
	assert(editor._player.visible and editor._timeline.size.x > 900 and editor._timeline.max_value > 0)
	assert(editor._timeline.value > 0 and editor._player.scale == Vector2.ONE)
	editor._on_work_phase_clicked(0)
	await create_timer(0.3).timeout
	assert(editor._build_dock_panel.visible and not editor._player.visible)
	UiMotion.animations_enabled = false
	editor._open_splash()
	assert(launch.visible and launch._still)
	launch._actions[2].pressed.emit()
	assert(not launch.visible and editor._tech_overlay.visible)
	editor._close_all_overlays()
	editor._open_splash()
	launch._actions[1].pressed.emit()
	assert(not launch.visible and editor._work_phase == 0)
	print("LAUNCH_AND_REPLAY_PASSED")
	quit()
