class_name UiMotion
extends RefCounted
## ReEnd-Components + ak-ui 120ms 机械感工业 HUD 动效引擎：
## - 统一采用 120ms TRANS_QUART / TRANS_EXPO 精准阻尼锁位（零果冻回弹）
## - 覆盖弹窗锁位、抽屉滑出、胶囊落位、列表阶梯显现与按钮机械微反馈
## - 在自动化验证（--verify*）与截图模式（--capture*）下自动瞬时完成

const DURATION: float = 0.12

static var animations_enabled: bool = true

static func is_instant() -> bool:
	if not animations_enabled:
		return true
	var args: PackedStringArray = OS.get_cmdline_user_args()
	return "--verify" in args or "--verify-live" in args or "--verify-controls" in args or "--capture" in args

static func pop_open(overlay: Control, panel: Control) -> void:
	if overlay == null:
		return
	if panel != null and panel.has_meta("opening"):
		var previous := panel.get_meta("opening") as Tween
		if previous != null and previous.is_valid():
			previous.kill()
	overlay.show()
	if is_instant() or panel == null:
		overlay.modulate.a = 1.0
		if panel != null:
			panel.modulate.a = 1.0
			panel.scale = Vector2.ONE
		return
	UiSfx.play("drawer")
	panel.pivot_offset = panel.size * 0.5
	overlay.modulate.a = 0.0
	panel.modulate.a = 0.45
	panel.scale = Vector2(0.985, 0.985)
	var tw: Tween = panel.create_tween()
	panel.set_meta("opening",tw)
	tw.set_parallel(true)
	tw.tween_property(overlay, "modulate:a", 1.0, DURATION).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	tw.tween_property(panel, "modulate:a", 1.0, DURATION).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)
	tw.tween_property(panel, "scale", Vector2.ONE, DURATION).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)

static func reveal_drawer(drawer: Control, from_right: bool = true) -> void:
	if drawer == null:
		return
	drawer.show()
	if is_instant():
		drawer.modulate.a = 1.0
		drawer.scale = Vector2.ONE
		return
	UiSfx.play("drawer")
	drawer.pivot_offset = Vector2(drawer.size.x, drawer.size.y * 0.5) if from_right else Vector2(drawer.size.x * 0.5, drawer.size.y)
	drawer.modulate.a = 0.0
	drawer.scale = Vector2(0.96, 1.0) if from_right else Vector2(1.0, 0.96)
	var tw: Tween = drawer.create_tween()
	tw.set_parallel(true)
	tw.tween_property(drawer, "modulate:a", 1.0, DURATION).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	tw.tween_property(drawer, "scale", Vector2.ONE, DURATION).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)

static func reveal_banner(banner: Control) -> void:
	if banner == null:
		return
	banner.show()
	if is_instant():
		banner.modulate.a = 1.0
		banner.scale = Vector2.ONE
		return
	banner.pivot_offset = Vector2(banner.size.x * 0.5, 0.0)
	banner.modulate.a = 0.0
	banner.scale = Vector2(0.98, 0.92)
	var tw: Tween = banner.create_tween()
	tw.set_parallel(true)
	tw.tween_property(banner, "modulate:a", 1.0, DURATION).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	tw.tween_property(banner, "scale", Vector2.ONE, DURATION).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)

static func stagger_children(container: Container, step_delay: float = 0.018) -> void:
	if container == null or not container.is_visible_in_tree() or is_instant():
		return
	var count: int = mini(container.get_child_count(), 10)
	for i: int in range(count):
		var raw_child: Node = container.get_child(i)
		if raw_child is Control:
			var child: Control = raw_child as Control
			child.modulate.a = 0.0
			var tw: Tween = child.create_tween()
			tw.tween_property(child, "modulate:a", 1.0, DURATION).set_delay(float(i) * step_delay).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)

static func attach_button_motion(btn: Button) -> void:
	if btn == null:
		return
	btn.mouse_entered.connect(func() -> void:
		if is_instant() or btn.disabled or not btn.is_inside_tree():
			return
		var tw: Tween = btn.create_tween()
		tw.tween_property(btn, "modulate", Color(1.07, 1.07, 1.05, 1.0), DURATION).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	)
	btn.mouse_exited.connect(func() -> void:
		if is_instant() or not btn.is_inside_tree():
			return
		var tw: Tween = btn.create_tween()
		tw.tween_property(btn, "modulate", Color.WHITE, DURATION).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	)
	btn.button_down.connect(func() -> void:
		if is_instant() or btn.disabled or not btn.is_inside_tree():
			return
		UiSfx.play("tap")
		btn.pivot_offset = btn.size * 0.5
		var tw: Tween = btn.create_tween()
		tw.set_parallel(true)
		tw.tween_property(btn, "scale", Vector2(0.955, 0.955), 0.055).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
		tw.tween_property(btn, "modulate", Color(1.16, 1.15, 0.95, 1.0), 0.055).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	)
	btn.button_up.connect(func() -> void:
		if is_instant() or not btn.is_inside_tree():
			return
		var tw: Tween = btn.create_tween()
		tw.set_parallel(true)
		tw.tween_property(btn, "scale", Vector2.ONE, DURATION).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)
		tw.tween_property(btn, "modulate", Color.WHITE, DURATION).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	)

static func reveal_dock(dock: Control) -> void:
	if dock == null:
		return
	dock.show()
	if is_instant():
		dock.modulate.a = 1.0
		dock.scale = Vector2.ONE
		return
	dock.pivot_offset = Vector2(dock.size.x * 0.5, dock.size.y)
	dock.modulate.a = 0.0
	dock.scale = Vector2(0.985, 0.92)
	var tw: Tween = dock.create_tween()
	tw.set_parallel(true)
	tw.tween_property(dock, "modulate:a", 1.0, 0.16).set_trans(Tween.TRANS_QUART).set_ease(Tween.EASE_OUT)
	tw.tween_property(dock, "scale", Vector2.ONE, 0.16).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)

static func enter_detail(overlay: Control, panel: Control) -> void:
	pop_open(overlay,panel)

static func snap_focus(ctrl: Control) -> void:
	if ctrl == null or is_instant() or not ctrl.is_inside_tree():
		return
	ctrl.modulate = Color(1.18, 1.18, 1.08, 1.0)
	var tw: Tween = ctrl.create_tween()
	tw.tween_property(ctrl, "modulate", Color.WHITE, DURATION).set_trans(Tween.TRANS_EXPO).set_ease(Tween.EASE_OUT)
