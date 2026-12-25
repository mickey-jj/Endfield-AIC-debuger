extends Control

enum Mode { SELECT, PLACE, BELT, PIPE, BATCH, MOVE, STAMP, RESOURCE }
enum FileAction { IMPORT, EXPORT, REPORT }

const SAMPLE: String = "res://data/sample-wuling.json"
const REPAIRED: String = "res://data/sample-repaired.json"
const LAYERS: Array[String] = ["全层", "物品", "流体"]
const SLOT_SEEDS: Array[String] = ["", "", "", "", "", ""]
const VERIFY_SLOT_SEEDS: Array[String] = ["furnance_1", "grinder_1", "mix_pool_1", "storager_1",
	"unloader_1", "log_splitter"]
const SPEED_PRESETS: Array[float] = [0.0, 1.0, 5.0, 25.0, 100.0, 3600.0]
## 未在系统设置中改动时长时的默认仿真秒数（dense 逐拍推进，30 分钟 = 7200 拍）。
const DEFAULT_SECONDS: int = 1800

var _catalog: Dictionary = {}
var _layout: Dictionary = {}
var _definitions: Dictionary = {}
var _items: Dictionary = {}
var _recipes: Dictionary = {}
var _examples: Array[Dictionary] = []
var _history: EditorHistory = EditorHistory.new()
var _selection: Array[String] = []
var _slots: Array[String] = SLOT_SEEDS.duplicate()
var _slot_buttons: Array[Button] = []
var _slot_icons: Array[TextureRect] = []
var _slot_plus_labels: Array[Label] = []
var _slot_labels: Array[Label] = []
var _slot_clear_buttons: Array[Button] = []
var _tool_buttons: Dictionary = {}
var _diagnosis: Dictionary = {}
var _result: Dictionary = {}
var _options: Dictionary = {"seconds": DEFAULT_SECONDS, "order": "VerifyBoth", "portCursor": null, "cellDelayMs": null, "changes": []}
var _transport: LocalTransport
var _board: FactoryCanvas
var _inspector: DebugInspector
var _inspector_frame: PanelContainer
var _catalog_panel: DeviceCatalog
var _blueprints: BlueprintDrawer
var _blueprint_overlay: CenterContainer
var _brief: BriefPanel
var _brief_overlay: CenterContainer
var _settings_page: SettingsPage
var _settings_overlay: CenterContainer
var _industrial_overlay: CenterContainer
var _industrial_page := preload("res://ui/industrial_page.gd").new()
var _tech_page: TechLabPage
var _tech_overlay: CenterContainer
var _studio_page: BlueprintStudioPage
var _studio_overlay: CenterContainer
var _guide_page: GuidePage
var _guide_overlay: CenterContainer
var _compliance_dialog: ComplianceDialog
var _compliance_overlay: CenterContainer
var _selection_page: SelectionAnalysisPage
var _selection_overlay: CenterContainer
var _base_config_page: BaseConfigPage
var _base_config_overlay: CenterContainer
var _workspace_page: WorkspaceOverviewPage
var _workspace_overlay: CenterContainer
var _detail_page: FactoryDetailPage
var _detail_overlay: CenterContainer
var _hud_fx: HudFxLayer
var _splash: SplashOverlay

var _batch_bar: PanelContainer
var _mode_banner: PanelContainer
var _mode_banner_label: Label
var _sim_banner: PanelContainer
var _sim_banner_label: Label
var _sim_banner_fault_btn: Button
var _sim_banner_overview_btn: Button
var _build_dock_panel: PanelContainer
var _legend_pill: PanelContainer
var _zoom_pill: PanelContainer
var _zoom_label: Label
var _base_tabs_row: HBoxContainer
var _mode_tabs: Array[Button] = []
var _work_phase: int = 0 # 0=搭建, 1=仿真, 2=分析
var _hud_status: Label
var _sfx: UiSfx
var _regions: Dictionary = {}
var _region_switch: Button
var _workspace: Dictionary = {}
var _workspace_templates: Array[Dictionary] = []
var _workspace_sim: Dictionary = {}
var _isolated: bool = false
var _return_to_base: Button
var _resume_region: String = "wuling"
var _active_base_id: String = ""
var _in_verify_mode: bool = false
var _presets_catalog: Dictionary = {}
var _ui_settings: Dictionary = {
	"bottom_build_bar": true,
	"blueprint_mode": false,
	"show_labels": true,
	"show_icons": true,
	"show_power_aura": true,
	"enable_animations": true,
	"show_splash": true,
	"allow_draft_placement": false,
	"seconds": DEFAULT_SECONDS,
	"order": "VerifyBoth",
}
var _speed_multiplier: float = 1.0
var _speed_buttons: Dictionary = {}
var _pending_auto_speed: float = 0.0
var _include_vent := false
var _resource_kind_idx: int = 0
var _title: Label
var _tool_label: Label
var _message: Label
var _layer_button: Button = null
var _more_button: Button = null
var _run_button: Button
var _player: PanelContainer
var _timeline: HSlider
var _play_button: Button
var _fault_button: Button
var _clock: Label
var _files: FileDialog
var _file_action: FileAction = FileAction.IMPORT
var _mode: Mode = Mode.SELECT
var _tool: String = ""
var _rotation: int = 0
var _module: Dictionary = {}
var _clipboard: Dictionary = {}
var _module_stores: Dictionary = {}
var _moving_base: Dictionary = {}
var _grab: Vector2i = Vector2i.ZERO
var _source: Dictionary = {}
var _existing_route: Dictionary = {}
var _wire_base: Dictionary = {}
var _vertical: bool = false
var _layer: int = 0
var _revision: int = 0
var _serial: int = 0
var _request: int = 0
var _pending_request: int = -1
var _blueprint_import_request: int = -1
var _pending_revision: int = -1
var _running: bool = false
var _loaded_catalog: bool = false
var _show_diagnosis: bool = false
var _playing: bool = false
var _clock_cursor: float = 0.0
var _cursor: Vector2 = Vector2.ZERO
var _cursor_cell: Vector2i = Vector2i.ZERO
var _last_wire_cell: Vector2i = Vector2i(-300, -300)
var _last_terminal: Dictionary = {}
var _preview: Dictionary = {}
var _message_timeout: float = 0.0
var _capture_mode: bool = false

func _ready() -> void:
	theme = WorkbenchStyle.theme_for_project()
	_catalog = LayoutData.read(LayoutData.CATALOG_PATH)
	_layout = LayoutData.read(SAMPLE)
	_examples.assign([_layout, LayoutData.read(REPAIRED)])
	_transport = LocalTransport.new()
	_transport.received.connect(_on_response)
	_transport.progress.connect(_on_stream_progress)
	add_child(_transport)
	var args: PackedStringArray = OS.get_cmdline_user_args()
	_in_verify_mode = "--verify" in args or "--verify-live" in args or "--verify-controls" in args
	_capture_mode = "--capture" in args
	_sfx = UiSfx.new()
	add_child(_sfx)
	_build_shell()
	_refresh_registry()
	_sync_board()
	_board.fit()
	GetCatalogRequest.send(_transport)
	GetPresetsRequest.send(_transport)
	if not _in_verify_mode:
		GetWorkspaceDefaultsRequest.send(_transport)
	if _in_verify_mode:
		call_deferred("_verify", "--verify-live" in args)
	elif _capture_mode:
		call_deferred("_capture")
	elif _ui_settings.get("show_splash", true) as bool:
		call_deferred("_open_splash")

func _open_splash() -> void:
	if is_instance_valid(_splash):
		if not _workspace.is_empty():
			_splash.set_workspace_status("%s    /    %d 座基地" % [str(_workspace.get("name", "")), LayoutData.records(_workspace.get("bases", [])).size()], true)
		_splash.start_boot(false)

func _build_shell() -> void:
	_board = FactoryCanvas.new()
	_board.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_board.clicked.connect(_canvas_clicked)
	_board.aimed.connect(_aim)
	_board.frame_selected.connect(_select_frame)
	_board.drag_started.connect(_drag_begin)
	_board.drag_released.connect(_drag_end)
	_board.wire_dragged.connect(_wire_drag)
	_board.hovered_changed.connect(_on_board_hover)
	_board.context_requested.connect(_on_canvas_context)
	_board.canceled.connect(_cancel)
	add_child(_board)
	_build_header()
	_build_dock()
	_build_panels()
	_build_popups()
	_hud_fx = HudFxLayer.new()
	add_child(_hud_fx)

func _build_header() -> void:
	var frame: PanelContainer = PanelContainer.new()
	frame.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	frame.offset_left = 16
	frame.offset_right = -16
	frame.offset_top = 10
	frame.add_theme_stylebox_override("panel", WorkbenchStyle.hud_panel(WorkbenchStyle.PANEL, 10, false, 14))
	add_child(frame)
	var row: HBoxContainer = HBoxContainer.new()
	row.add_theme_constant_override("separation", 12)
	frame.add_child(row)

	_region_switch = _ghost("武陵 ⇄", "切换武陵与四号谷地，各区独立保存本次编辑", _toggle_region)
	_region_switch.hide()
	row.add_child(_region_switch)

	_title = WorkbenchStyle.label("武陵", WorkbenchStyle.FONT_TITLE, WorkbenchStyle.TEXT)
	row.add_child(_title)
	_base_tabs_row = HBoxContainer.new()
	_base_tabs_row.add_theme_constant_override("separation", 6)
	row.add_child(_base_tabs_row)
	row.add_child(_ghost("尺寸", "设置尺寸、查看地区存取线或新增基地", _open_base_config))

	row.add_child(WorkbenchStyle.spacer())

	# 三模式分段切换器：搭建 | 仿真 | 分析（居中留白）
	var mode_group: PanelContainer = PanelContainer.new()
	mode_group.add_theme_stylebox_override("panel", WorkbenchStyle.box(WorkbenchStyle.WELL, WorkbenchStyle.STROKE, 4, 0))
	row.add_child(mode_group)
	var mode_row: HBoxContainer = HBoxContainer.new()
	mode_row.add_theme_constant_override("separation", 4)
	mode_group.add_child(mode_row)
	for pair: Array in [[0, "搭建"], [1, "仿真"], [2, "分析"]]:
		var idx: int = pair[0] as int
		var mbtn: Button = WorkbenchStyle.button(str(pair[1]), _on_work_phase_clicked.bind(idx))
		mode_row.add_child(mbtn)
		_mode_tabs.append(mbtn)

	row.add_child(WorkbenchStyle.spacer())

	row.add_child(_ghost("公开蓝图", "载入原始蓝图，检查每台设备的运行状态", _open_industrial))
	row.add_child(_ghost("案例", "配平模块库与社区赤石科技案例", _open_tech_lab.bind(0)))
	row.add_child(_ghost("蓝图", "蓝图库与独立蓝图编辑器 (F1)", _toggle_blueprints))
	_more_button = _ghost("更多 ▾", "图层切换、撤销/重做、工业简报、系统设置、操作引导与全屏", _open_more_menu)
	row.add_child(_more_button)

	_run_button = WorkbenchStyle.primary_button("▶ 运行仿真", _simulate)
	_run_button.tooltip_text = "运行多基地并行仿真（含合规与存取线校验）"
	row.add_child(_run_button)

	# 顶部浮动胶囊宿主页（框选胶囊 / 模式提示胶囊 / 仿真结果胶囊互斥展示）
	var batch_wrap: CenterContainer = CenterContainer.new()
	batch_wrap.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	batch_wrap.offset_top = 98
	batch_wrap.offset_bottom = 176
	batch_wrap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(batch_wrap)

	_batch_bar = PanelContainer.new()
	_batch_bar.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.PIPE, Color("#162025", 0.96), 10))
	_batch_bar.hide()
	batch_wrap.add_child(_batch_bar)
	var brow: HBoxContainer = HBoxContainer.new()
	_batch_bar.add_child(brow)
	brow.add_child(_action("✦ 自动分析", "统计框选区域净产耗、功耗与紧凑度", _analyse_selection))
	brow.add_child(_action("⚡ 隔离调试", "为跨框端口挂载虚拟边界独立仿真", _simulate_selection))
	brow.add_child(_action("蓝图编辑", "送入独立蓝图编辑器", _open_studio_from_selection))
	brow.add_child(_action("复制", "复制选区 (Ctrl+C)", _copy_selection))
	brow.add_child(_ghost("收纳", "收回选区 (F)", _stow))

	_mode_banner = PanelContainer.new()
	_mode_banner.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.ACCENT, Color("#182019", 0.95), 10))
	_mode_banner.hide()
	batch_wrap.add_child(_mode_banner)
	var mrow: HBoxContainer = HBoxContainer.new()
	mrow.add_theme_constant_override("separation", 12)
	_mode_banner.add_child(mrow)
	_mode_banner_label = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.ACCENT)
	mrow.add_child(_mode_banner_label)
	mrow.add_child(_ghost("退出 (Esc)", "退出当前工具模式", _cancel_tool))

	_sim_banner = PanelContainer.new()
	_sim_banner.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.OK, Color("#131B1A", 0.96), 10))
	_sim_banner.hide()
	batch_wrap.add_child(_sim_banner)
	var srow: HBoxContainer = HBoxContainer.new()
	srow.add_theme_constant_override("separation", 10)
	_sim_banner.add_child(srow)
	_sim_banner_label = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.TEXT)
	srow.add_child(_sim_banner_label)
	_sim_banner_fault_btn = WorkbenchStyle.primary_button("⚡ 定位堵塞", _first_fault)
	srow.add_child(_sim_banner_fault_btn)
	_sim_banner_overview_btn = WorkbenchStyle.secondary_button("◆ 查看总览", _open_analysis_view)
	srow.add_child(_sim_banner_overview_btn)
	srow.add_child(_ghost("×", "收起结果条", func() -> void: _sim_banner.hide()))

func _build_dock() -> void:
	# 画布左下角：状态图例胶囊
	_legend_pill = PanelContainer.new()
	_legend_pill.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	_legend_pill.offset_left = 18
	_legend_pill.offset_right = 460
	_legend_pill.offset_bottom = -222
	_legend_pill.offset_top = -278
	_legend_pill.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_legend_pill.add_theme_stylebox_override("panel", WorkbenchStyle.hud_panel(WorkbenchStyle.PANEL, 8, false, 10))
	add_child(_legend_pill)
	var lrow: HBoxContainer = HBoxContainer.new()
	lrow.add_theme_constant_override("separation", 14)
	lrow.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_legend_pill.add_child(lrow)
	lrow.add_child(WorkbenchStyle.label("● 运行", WorkbenchStyle.FONT_MIN, WorkbenchStyle.OK))
	lrow.add_child(WorkbenchStyle.label("● 堵塞", WorkbenchStyle.FONT_MIN, WorkbenchStyle.ALERT))
	lrow.add_child(WorkbenchStyle.label("□ 供电区", WorkbenchStyle.FONT_MIN, WorkbenchStyle.PIPE))

	# 画布右下角：缩放便捷控件
	_zoom_pill = PanelContainer.new()
	_zoom_pill.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	_zoom_pill.offset_right = -18
	_zoom_pill.offset_left = -360
	_zoom_pill.offset_bottom = -222
	_zoom_pill.offset_top = -290
	_zoom_pill.add_theme_stylebox_override("panel", WorkbenchStyle.hud_panel(WorkbenchStyle.PANEL, 8, false, 10))
	add_child(_zoom_pill)
	var zrow: HBoxContainer = HBoxContainer.new()
	zrow.add_theme_constant_override("separation", 6)
	_zoom_pill.add_child(zrow)
	zrow.add_child(_ghost("－", "缩小画布", func() -> void: _board.zoom_by(1.0 / 1.18)))
	_zoom_label = WorkbenchStyle.mono_label("100%", WorkbenchStyle.FONT_MIN, WorkbenchStyle.TEXT)
	_zoom_label.custom_minimum_size.x = 86.0
	_zoom_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	zrow.add_child(_zoom_label)
	zrow.add_child(_ghost("＋", "放大画布", func() -> void: _board.zoom_by(1.18)))
	zrow.add_child(_ghost("适配", "自适应居中当前工厂 (Home)", func() -> void: _board.fit()))

	var footer: CenterContainer = CenterContainer.new()
	footer.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	footer.offset_bottom = -10
	footer.offset_top = -210
	footer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(footer)
	var column: VBoxContainer = VBoxContainer.new()
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.custom_minimum_size.x = 1640
	column.add_theme_constant_override("separation", 6)
	footer.add_child(column)

	# 仿真播放条（与建造栏互斥，彻底消除溢出）
	_player = PanelContainer.new()
	_player.add_theme_stylebox_override("panel", WorkbenchStyle.hud_panel(WorkbenchStyle.PANEL, 12, true, 14))
	_player.hide()
	column.add_child(_player)
	var timeline_row: HBoxContainer = HBoxContainer.new()
	timeline_row.add_theme_constant_override("separation", 8)
	var playback := VBoxContainer.new()
	playback.add_theme_constant_override("separation", 6)
	_player.add_child(playback)
	var scrub := HBoxContainer.new()
	scrub.add_theme_constant_override("separation", 24)
	playback.add_child(scrub)
	playback.add_child(timeline_row)
	_play_button = WorkbenchStyle.primary_button("播放", _toggle_play)
	timeline_row.add_child(_play_button)
	_return_to_base = _ghost("退出隔离", "恢复本次工作区的仿真结果", _exit_isolation)
	_return_to_base.hide()
	timeline_row.add_child(_return_to_base)
	for spd: float in SPEED_PRESETS:
		var lbl: String = "0×" if is_zero_approx(spd) else "%d×" % int(spd)
		var sbtn: Button = _action(lbl, "时停" if is_zero_approx(spd) else "%d倍速加速" % int(spd), _set_speed.bind(spd))
		sbtn.custom_minimum_size.x = 96
		timeline_row.add_child(sbtn)
		_speed_buttons[spd] = sbtn
	timeline_row.add_child(_action("+0.5s", "单步推进 1 拍", _step_once))
	_timeline = HSlider.new()
	_timeline.step = 0.5
	_timeline.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_timeline.custom_minimum_size.x = 190.0
	_timeline.value_changed.connect(_seek)
	_timeline.custom_minimum_size.y = 38
	_timeline.tick_count = 31
	_timeline.ticks_on_borders = true
	_timeline.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	_timeline.tooltip_text = "拖动时间轴，以半秒为单位查看产线状态"
	var track := StyleBoxFlat.new()
	track.bg_color = WorkbenchStyle.STROKE_BRIGHT
	track.content_margin_top = 4
	track.content_margin_bottom = 4
	_timeline.add_theme_stylebox_override("slider", track)
	var played: StyleBoxFlat = track.duplicate() as StyleBoxFlat
	played.bg_color = WorkbenchStyle.ACCENT
	_timeline.add_theme_stylebox_override("grabber_area", played)
	_timeline.add_theme_stylebox_override("grabber_area_highlight", played)
	scrub.add_child(_timeline)
	_clock = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.ACCENT)
	_clock.custom_minimum_size.x = 312
	_clock.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	scrub.add_child(_clock)
	timeline_row.add_child(WorkbenchStyle.spacer())
	_fault_button = WorkbenchStyle.primary_button("⚡ 堵塞根因", _first_fault)
	timeline_row.add_child(_fault_button)
	timeline_row.add_child(_ghost("← 返回搭建", "切回建造快捷栏", _on_work_phase_clicked.bind(0)))

	# 原版底部快捷建造栏
	_build_dock_panel = PanelContainer.new()
	_build_dock_panel.add_theme_stylebox_override("panel", WorkbenchStyle.hud_panel(WorkbenchStyle.PANEL, 10, false, 14))
	column.add_child(_build_dock_panel)
	var row: HBoxContainer = HBoxContainer.new()
	row.add_theme_constant_override("separation", 8)
	_build_dock_panel.add_child(row)

	var batch_btn: Button = _icon_tile("框选 X", GameAssets.device_icon("log_conditioner"), "框选调试与批量操作 (X)", _choose_tool.bind(Mode.BATCH), 122)
	batch_btn.toggle_mode = true
	row.add_child(batch_btn)
	_tool_buttons[Mode.BATCH] = batch_btn

	var belt_btn: Button = _icon_tile("传送带 E", GameAssets.device_icon("belt"), "铺设传送带 (E)", _choose_tool.bind(Mode.BELT), 146)
	belt_btn.toggle_mode = true
	row.add_child(belt_btn)
	_tool_buttons[Mode.BELT] = belt_btn

	var pipe_btn: Button = _icon_tile("水管 Q", GameAssets.device_icon("pipe"), "铺设流体水管 (Q)", _choose_tool.bind(Mode.PIPE), 130)
	pipe_btn.toggle_mode = true
	row.add_child(pipe_btn)
	_tool_buttons[Mode.PIPE] = pipe_btn

	row.add_child(VSeparator.new())
	row.add_child(_icon_tile("建造 Z", GameAssets.device_icon("sp_hub_1"), "展开全部原版设施建造目录 (Z)", _toggle_catalog, 126))

	for index: int in range(_slots.size()):
		var button: Button = Button.new()
		button.focus_mode = Control.FOCUS_NONE
		button.custom_minimum_size = Vector2(148, 110)
		button.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
		button.pressed.connect(_choose_slot.bind(index))
		button.gui_input.connect(_slot_input.bind(index))
		UiMotion.attach_button_motion(button)
		var vbox: VBoxContainer = VBoxContainer.new()
		vbox.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		vbox.alignment = BoxContainer.ALIGNMENT_CENTER
		vbox.add_theme_constant_override("separation", 2)
		vbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
		button.add_child(vbox)
		var icon_rect: TextureRect = TextureRect.new()
		icon_rect.custom_minimum_size = Vector2(54, 54)
		icon_rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		icon_rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		icon_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
		vbox.add_child(icon_rect)
		var plus_lbl: Label = WorkbenchStyle.label("＋", WorkbenchStyle.FONT_TITLE, WorkbenchStyle.MUTED)
		plus_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		plus_lbl.mouse_filter = Control.MOUSE_FILTER_IGNORE
		vbox.add_child(plus_lbl)
		var cap: Label = WorkbenchStyle.label(str(index + 1), WorkbenchStyle.FONT_MIN, WorkbenchStyle.TEXT)
		cap.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		cap.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		cap.mouse_filter = Control.MOUSE_FILTER_IGNORE
		vbox.add_child(cap)

		var clr_btn: Button = Button.new()
		clr_btn.text = "×"
		clr_btn.focus_mode = Control.FOCUS_NONE
		clr_btn.tooltip_text = "清空快捷槽 %d" % (index + 1)
		clr_btn.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT)
		clr_btn.offset_left = -36
		clr_btn.offset_right = -2
		clr_btn.offset_top = 2
		clr_btn.offset_bottom = 36
		var clr_norm: ChamferStyleBox = WorkbenchStyle.box(Color("#1A2026", 0.92), WorkbenchStyle.STROKE_BRIGHT, 0, 0)
		var clr_hov: ChamferStyleBox = WorkbenchStyle.box(Color("#3A1A1E", 0.96), WorkbenchStyle.ALERT, 0, 0)
		clr_btn.add_theme_stylebox_override("normal", clr_norm)
		clr_btn.add_theme_stylebox_override("hover", clr_hov)
		clr_btn.add_theme_color_override("font_color", WorkbenchStyle.MUTED)
		clr_btn.add_theme_color_override("font_hover_color", WorkbenchStyle.ALERT)
		clr_btn.add_theme_font_size_override("font_size", WorkbenchStyle.FONT_MIN)
		clr_btn.pressed.connect(_clear_slot.bind(index))
		button.add_child(clr_btn)

		_slot_buttons.append(button)
		_slot_icons.append(icon_rect)
		_slot_plus_labels.append(plus_lbl)
		_slot_labels.append(cap)
		_slot_clear_buttons.append(clr_btn)
		row.add_child(button)

	row.add_child(VSeparator.new())
	var res_btn: Button = _icon_tile("气矿", GameAssets.device_icon("gas_pump_1"), "AIC 外采集，连续点击切换息壤气、惰气、矿脉和水源", _cycle_resource_tool, 106)
	res_btn.toggle_mode = true
	row.add_child(res_btn)
	_tool_buttons[Mode.RESOURCE] = res_btn

	var info_panel: PanelContainer = PanelContainer.new()
	info_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var info_sb: ChamferStyleBox = WorkbenchStyle.box(Color("#0D1318", 0.88), WorkbenchStyle.STROKE_BRIGHT, 8, 0)
	info_sb.cut_br = 8.0
	info_sb.border_width = 1.4
	info_panel.add_theme_stylebox_override("panel", info_sb)
	column.add_child(info_panel)
	var information: HBoxContainer = HBoxContainer.new()
	information.mouse_filter = Control.MOUSE_FILTER_IGNORE
	information.add_theme_constant_override("separation", 30)
	info_panel.add_child(information)
	_hud_status = WorkbenchStyle.mono_label("AIC", WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED)
	_hud_status.mouse_filter = Control.MOUSE_FILTER_IGNORE
	information.add_child(_hud_status)
	_tool_label = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.ACCENT)
	_tool_label.add_theme_color_override("font_color", WorkbenchStyle.TEXT)
	_tool_label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	information.add_child(_tool_label)
	_message = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.BELT)
	_message.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_message.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_message.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_message.mouse_filter = Control.MOUSE_FILTER_IGNORE
	information.add_child(_message)
	_sync_bottom_dock()

static func _icon_tile(caption: String, tex: Texture2D, tooltip: String, trigger: Callable, min_w: int = 112) -> Button:
	var btn: Button = Button.new()
	btn.focus_mode = Control.FOCUS_NONE
	btn.custom_minimum_size = Vector2(min_w, 106)
	btn.tooltip_text = tooltip
	btn.pressed.connect(trigger)
	UiMotion.attach_button_motion(btn)
	var vbox: VBoxContainer = VBoxContainer.new()
	vbox.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	vbox.alignment = BoxContainer.ALIGNMENT_CENTER
	vbox.add_theme_constant_override("separation", 2)
	vbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(vbox)
	if tex != null:
		var icon_rect: TextureRect = TextureRect.new()
		icon_rect.texture = tex
		icon_rect.custom_minimum_size = Vector2(54, 54)
		icon_rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		icon_rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		icon_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
		vbox.add_child(icon_rect)
	var lbl: Label = WorkbenchStyle.label(caption, WorkbenchStyle.FONT_MIN, WorkbenchStyle.TEXT)
	lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lbl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	vbox.add_child(lbl)
	return btn

func _build_panels() -> void:
	_inspector_frame = PanelContainer.new()
	_inspector_frame.set_anchors_and_offsets_preset(Control.PRESET_RIGHT_WIDE)
	_inspector_frame.offset_left = -574
	_inspector_frame.offset_right = -18
	_inspector_frame.offset_top = 96
	_inspector_frame.offset_bottom = -218
	_inspector_frame.add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 18))
	_inspector_frame.hide()
	add_child(_inspector_frame)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_inspector_frame.add_child(scroll)
	_inspector = DebugInspector.new()
	_inspector.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_inspector.field_updated.connect(_update_field)
	_inspector.rotate_pressed.connect(_rotate_selected)
	_inspector.move_pressed.connect(_begin_move)
	_inspector.copy_pressed.connect(_copy_selection)
	_inspector.stow_pressed.connect(_stow)
	_inspector.analyse_selection_pressed.connect(_analyse_selection)
	_inspector.simulate_selection_pressed.connect(_simulate_selection)
	_inspector.focus_element.connect(_jump_element)
	_inspector.detail_requested.connect(_open_device_detail)
	_inspector.dismissed.connect(_dismiss_inspector)
	scroll.add_child(_inspector)

	_catalog_panel = DeviceCatalog.new()
	_catalog_panel.selected.connect(_place)
	_catalog_panel.pinned.connect(_pin)
	_catalog_panel.unpinned.connect(_unpin)
	_catalog_panel.dismissed.connect(_toggle_catalog)
	_catalog_panel.hide()
	add_child(_catalog_panel)

func _build_popups() -> void:
	_blueprint_overlay = _overlay()
	_blueprints = BlueprintDrawer.new()
	_blueprints.dismissed.connect(func() -> void: _blueprint_overlay.hide())
	_blueprints.open_layout.connect(_open_layout)
	_blueprints.stamp_layout.connect(_stamp_blueprint)
	_blueprints.save_current.connect(_save_layout)
	_blueprints.save_selected.connect(_save_selection)
	_blueprints.import_requested.connect(_browse.bind(FileAction.IMPORT))
	_blueprints.export_requested.connect(_browse.bind(FileAction.EXPORT))
	_blueprints.report_requested.connect(_browse.bind(FileAction.REPORT))
	_blueprints.new_layout_requested.connect(func() -> void: _open_layout(LayoutData.fresh(_layout)))
	_blueprints.studio_requested.connect(func() -> void: _open_studio(_layout))
	_blueprint_overlay.add_child(_blueprints)

	_brief_overlay = _overlay()
	_brief = BriefPanel.new()
	_brief.dismissed.connect(_toggle_brief)
	_brief.jump_to.connect(_jump_time)
	_brief_overlay.add_child(_brief)

	_settings_overlay = _overlay()
	_settings_page = SettingsPage.new()
	_settings_page.dismissed.connect(func() -> void: _settings_overlay.hide())
	_settings_page.settings_changed.connect(_apply_settings)
	_settings_overlay.add_child(_settings_page)

	_industrial_overlay = _overlay()
	_industrial_page.dismissed.connect(_industrial_overlay.hide)
	_industrial_overlay.add_child(_industrial_page)
	_tech_overlay = _overlay()
	_tech_page = TechLabPage.new()
	_tech_page.dismissed.connect(func() -> void: _tech_overlay.hide())
	_tech_page.load_preset.connect(_load_preset)
	_tech_page.edit_in_blueprint.connect(_open_studio)
	_tech_overlay.add_child(_tech_page)

	_studio_overlay = _overlay()
	_studio_page = BlueprintStudioPage.new()
	_studio_page.dismissed.connect(func() -> void: _studio_overlay.hide())
	_studio_page.deploy_to_main.connect(_stamp_blueprint)
	_studio_page.save_to_shelf.connect(_save_to_shelf)
	_studio_overlay.add_child(_studio_page)

	_guide_overlay = _overlay()
	_guide_page = GuidePage.new()
	_guide_page.dismissed.connect(func() -> void: _guide_overlay.hide())
	_guide_page.tour_requested.connect(_run_tour_step)
	_guide_page.replay_splash.connect(_open_splash)
	_guide_overlay.add_child(_guide_page)

	_compliance_overlay = _overlay()
	_compliance_dialog = ComplianceDialog.new()
	_compliance_dialog.dismissed.connect(func() -> void: _compliance_overlay.hide())
	_compliance_dialog.locate_element.connect(func(id: String, base_id: String) -> void:
		if not base_id.is_empty() and base_id != _active_base_id:
			_switch_base(base_id)
		_jump_element(id)
	)
	_compliance_overlay.add_child(_compliance_dialog)

	_selection_overlay = _overlay()
	_selection_page = SelectionAnalysisPage.new()
	_selection_page.dismissed.connect(func() -> void: _selection_overlay.hide())
	_selection_page.isolate_debug_requested.connect(_simulate_selection)
	_selection_overlay.add_child(_selection_page)

	_base_config_overlay = _overlay()
	_base_config_page = BaseConfigPage.new()
	_base_config_page.dismissed.connect(func() -> void: _base_config_overlay.hide())
	_base_config_page.apply_base_config.connect(_apply_base_config)
	_base_config_page.add_base_from_template.connect(_add_base_from_template)
	_base_config_page.delete_current_base.connect(_delete_current_base)
	_base_config_overlay.add_child(_base_config_page)

	_workspace_overlay = _overlay()
	_workspace_page = WorkspaceOverviewPage.new()
	_workspace_page.dismissed.connect(func() -> void: _workspace_overlay.hide(); _sync_work_phase_tabs(1 if _work_phase == 1 else 0))
	_workspace_page.switch_base.connect(_switch_base)
	_workspace_page.jump_bottleneck.connect(_jump_workspace_bottleneck)
	_workspace_page.run_workspace_sim.connect(_simulate_workspace)
	_workspace_page.open_add_base.connect(_open_base_config)
	_workspace_overlay.add_child(_workspace_page)

	_detail_overlay = _overlay()
	_detail_page = FactoryDetailPage.new()
	_detail_page.edit_vent.connect(_inspect_vent)
	_detail_page.dismissed.connect(func() -> void: _detail_overlay.hide())
	_detail_page.field_updated.connect(_update_field)
	_detail_page.rotate_requested.connect(func() -> void:
		var before := _revision
		_rotate_selected()
		if _revision != before and not _selection.is_empty():
			_open_device_detail(_selection[0])
		else:
			_detail_page._bottom_status_lbl.text = "旋转后与其他设备或边界冲突"
	)
	_detail_page.move_requested.connect(_begin_move)
	_detail_page.copy_requested.connect(_copy_selection)
	_detail_page.stow_requested.connect(_stow)
	_detail_overlay.add_child(_detail_page)

	_splash = SplashOverlay.new()
	_splash.hide()
	_splash.action_chosen.connect(_on_splash_choice)
	add_child(_splash)

	_files = FileDialog.new()
	_files.access = FileDialog.ACCESS_FILESYSTEM
	_files.filters = PackedStringArray(["*.json ; JSON"])
	_files.file_selected.connect(_file_selected)
	add_child(_files)
	_apply_settings(_ui_settings)
	_set_speed(1.0, true)
	_sync_work_phase_tabs(0)

func _on_splash_choice(choice: String) -> void:
	match choice:
		"wuling":
			_set_work_phase(1)
			_pending_auto_speed = 5.0
			_simulate()
		"tech_lab":
			_set_work_phase(0)
			_open_tech_lab(1)
		_:
			_set_work_phase(0)
			_board.fit()

func _on_work_phase_clicked(phase: int) -> void:
	UiSfx.play("tap")
	if phase == 1:
		_set_work_phase(1)
		if _trace().is_empty():
			_simulate()
	elif phase == 2:
		_open_analysis_view()
	else:
		_set_work_phase(0)

func _set_work_phase(phase: int) -> void:
	_work_phase = phase
	_sync_work_phase_tabs(phase)
	_sync_bottom_dock()

func _sync_work_phase_tabs(active_phase: int) -> void:
	for i: int in range(_mode_tabs.size()):
		WorkbenchStyle.apply_segment_style(_mode_tabs[i], i == active_phase)

func _sync_bottom_dock() -> void:
	var has_trace: bool = not _trace().is_empty()
	var cat_open: bool = is_instance_valid(_catalog_panel) and _catalog_panel.visible
	var bottom_mode: bool = _ui_settings.get("bottom_build_bar", true) as bool
	var show_player: bool = _work_phase == 1 and has_trace and not cat_open
	if is_instance_valid(_player):
		if show_player and not _player.visible:
			UiMotion.reveal_dock(_player)
		_player.visible = show_player
		_return_to_base.visible = _isolated and not _workspace.is_empty()
	if is_instance_valid(_build_dock_panel):
		var building: bool = not show_player and not (cat_open and bottom_mode)
		if building and not _build_dock_panel.visible:
			UiMotion.reveal_dock(_build_dock_panel)
		_build_dock_panel.visible = building
	if _mode == Mode.SELECT and _selection.is_empty():
		_tool_label.text = _navigation_hint()
	if is_instance_valid(_legend_pill):
		_legend_pill.visible = (has_trace or not _workspace.is_empty()) and not cat_open
	if is_instance_valid(_zoom_pill):
		_zoom_pill.visible = not (cat_open and bottom_mode) and not (is_instance_valid(_inspector_frame) and _inspector_frame.visible)

func _open_analysis_view() -> void:
	if not _workspace.is_empty() and not _isolated:
		_sync_work_phase_tabs(2)
		_open_workspace_overview(1)
	else:
		_sync_work_phase_tabs(2)
		_toggle_brief()

func _overlay() -> CenterContainer:
	var center: CenterContainer = CenterContainer.new()
	center.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	center.mouse_filter = Control.MOUSE_FILTER_STOP
	center.hide()
	var shade: ColorRect = ColorRect.new()
	shade.color = Color(0.04, 0.055, 0.07, 0.76)
	var frost: ShaderMaterial = WorkbenchStyle.frosted_material(2.4, Color(0.05, 0.065, 0.08, 0.72))
	if frost != null:
		shade.material = frost
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	shade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	shade.hide()
	add_child(shade)
	center.visibility_changed.connect(func() -> void: shade.visible = center.visible)
	add_child(center)
	return center

func _open_more_menu() -> void:
	var menu: PopupMenu = PopupMenu.new()
	menu.add_item("图层切换 (F2) · 当前：%s" % LAYERS[_layer], 0)
	menu.add_separator()
	menu.add_item("↶ 撤销上一步 (Ctrl+Z)", 1)
	menu.add_item("↷ 重做 (Ctrl+Y)", 2)
	menu.add_separator()
	menu.add_theme_font_size_override("font_size", 30)
	menu.add_item("首墩 · 混合灌装", 7)
	menu.add_item("工业简报 / 示波器 (F10)", 3)
	menu.add_item("系统设置", 4)
	menu.add_item("操作引导与速览 (?)", 5)
	menu.add_item("切换全屏 / 窗口 (F11)", 6)
	menu.id_pressed.connect(func(action_id: int) -> void:
		match action_id:
			0: _cycle_layer()
			1: _undo()
			2: _redo()
			3: _toggle_brief()
			4: _toggle_settings()
			5: _toggle_guide()
			6: _toggle_fullscreen()
			7: add_child(preload("res://ui/shoudun.gd").new())
	)
	menu.popup_hide.connect(menu.queue_free)
	add_child(menu)
	if is_instance_valid(_more_button):
		var r: Rect2 = _more_button.get_global_rect()
		menu.position = Vector2i(int(r.position.x) - 120, int(r.position.y + r.size.y + 8))
	menu.popup()

static func _action(label: String, tooltip: String, trigger: Callable) -> Button:
	var button: Button = WorkbenchStyle.secondary_button(label, trigger)
	button.tooltip_text = tooltip
	return button

static func _ghost(label: String, tooltip: String, trigger: Callable) -> Button:
	var button: Button = WorkbenchStyle.ghost_button(label, trigger)
	button.tooltip_text = tooltip
	return button

func _refresh_registry() -> void:
	_definitions = LayoutData.index(_catalog.get("facilities", []))
	_items = LayoutData.index(_catalog.get("items", []))
	_recipes.clear()
	for recipe: Dictionary in LayoutData.records(_catalog.get("recipes", [])):
		var facility: String = recipe.get("facility", "") as String
		var bucket: Array[Dictionary] = LayoutData.records(_recipes.get(facility, []))
		bucket.append(recipe)
		_recipes[facility] = bucket
	_board.definitions = _definitions
	_board.items_map = _items
	var recipes_idx: Dictionary = LayoutData.index(_catalog.get("recipes", []))
	_board.recipes_map = recipes_idx
	if is_instance_valid(_tech_page):
		_tech_page.set_render_registry(_definitions, _items, recipes_idx)
	var entries: Array[Dictionary] = []
	for definition: Dictionary in LayoutData.records(_catalog.get("facilities", [])):
		if definition.get("size") != null:
			entries.append(definition)
	_catalog_panel.set_entries(entries)
	_refresh_slots()

func _refresh_slots() -> void:
	for index: int in range(_slot_buttons.size()):
		var def_id: String = _slots[index]
		var filled: bool = not def_id.is_empty()
		var data: Dictionary = _definitions.get(def_id, {}) as Dictionary
		var button: Button = _slot_buttons[index]
		var name_here: String = str(data.get("name", ""))
		var display: String = name_here.replace("协议储存箱", "储存箱").replace("仓库取货口", "取货口").replace("仓库存货口", "存货口").replace("扩容反应池", "扩容池").replace("管道分流器", "管分").replace("管道汇流器", "管汇")
		if filled:
			button.remove_theme_stylebox_override("normal")
		else:
			button.add_theme_stylebox_override("normal", WorkbenchStyle.box(WorkbenchStyle.WELL, WorkbenchStyle.STROKE, 0, 0))
		_slot_icons[index].visible = filled
		_slot_icons[index].texture = GameAssets.device_icon(def_id) if filled else null
		_slot_plus_labels[index].visible = not filled
		_slot_clear_buttons[index].visible = filled
		_slot_labels[index].text = "%d %s" % [index + 1, display.left(3)] if filled else "%d" % (index + 1)
		_slot_labels[index].add_theme_color_override("font_color", WorkbenchStyle.TEXT if filled else WorkbenchStyle.MUTED)
		button.tooltip_text = "%s（点击放置，右上角 × 或右键删除）" % name_here if filled else "空快捷槽 %d（点击打开建造目录添加设施）" % (index + 1)
	if is_instance_valid(_catalog_panel):
		_catalog_panel.set_pinned_slots(_slots)

func _sync_board(refresh_panel: bool = true) -> void:
	var w: int = _layout.get("width", 40) as int
	var h: int = _layout.get("height", 40) as int
	if _workspace.is_empty():
		_title.text = "%s  %d×%d" % [str(_layout.get("name", "武陵")).left(7), w, h]
		_title.visible = true
	else:
		_title.visible = false
	_sync_active_base_into_workspace()
	_board.layout = _layout
	_board.selection = _selection
	_board.draft_overlaps = _local_overlap_ids()
	_batch_bar.visible = _selection.size() >= 2 or (_mode == Mode.BATCH and _selection.size() == 1)
	if _batch_bar.visible:
		_mode_banner.hide()
		_sim_banner.hide()
	_board.queue_redraw()
	if refresh_panel:
		_refresh_inspector()
	_update_tools()

func _refresh_inspector() -> void:
	var issues: Array[Dictionary] = []
	if _show_diagnosis:
		issues = LayoutData.records(_diagnosis.get("issues", []))
	var should_show: bool = _mode in [Mode.SELECT, Mode.BATCH] and (not _selection.is_empty() or not issues.is_empty())
	var was_visible: bool = _inspector_frame.visible
	_inspector_frame.visible = should_show
	_zoom_pill.visible = not should_show and not _catalog_panel.visible
	if not should_show:
		return
	var picked: String = _selection[0] if not _selection.is_empty() else ""
	var device: Dictionary = _device(picked)
	var definition: Dictionary = _definitions.get(device.get("definition"), {}) as Dictionary
	var recipes: Array[Dictionary] = LayoutData.records(_recipes.get(device.get("definition"), []))
	var snapshot: Dictionary = _device_at_cursor(picked)
	var route: Dictionary = _route(picked)
	_inspector.display(device, definition, recipes, snapshot, _items, route, _selection.size(), issues, _layout)
	if not route.is_empty():
		var queue := _board.line_items.get(picked,[]) as Array
		_inspector.add_child(WorkbenchStyle.label("在途物品   %d" % queue.size()))
		var count: Dictionary = {}
		for item: Variant in queue:
			count[item] = (count.get(item,0) as int)+1
		for item: Variant in count:
			var meta := _items.get(item,{}) as Dictionary
			_inspector.add_child(WorkbenchStyle.note("%s × %d" % [str(meta.get("name",item)),count[item]]))
	if not route.is_empty() and _board.blocked_lines.has(picked):
		_inspector.add_child(WorkbenchStyle.note("线路堵塞，物料仍在带上。请检查下游容量和物料相态。",WorkbenchStyle.ALERT))
	if not was_visible:
		UiMotion.reveal_drawer(_inspector_frame, true)

func _device(id: String) -> Dictionary:
	return LayoutData.index(_layout.get("devices", [])).get(id, {}) as Dictionary

func _route(id: String) -> Dictionary:
	return LayoutData.index(_layout.get("routes", [])).get(id, {}) as Dictionary

func _notice(value: String, tint: Color = WorkbenchStyle.MUTED) -> void:
	_message.text = value
	_message.add_theme_color_override("font_color", tint)
	_message_timeout = 3.6

func _process(delta: float) -> void:
	if _message_timeout > 0.0:
		_message_timeout -= delta
		if _message_timeout <= 0.0:
			_message.text = ""
	var focus: Control = get_viewport().gui_get_focus_owner()
	var modal_open: bool = _catalog_panel.visible or _industrial_overlay.visible or _blueprint_overlay.visible or _brief_overlay.visible \
		or _settings_overlay.visible or _tech_overlay.visible or _studio_overlay.visible \
		or _guide_overlay.visible or _compliance_overlay.visible or _selection_overlay.visible \
		or _base_config_overlay.visible or _workspace_overlay.visible or _detail_overlay.visible or (is_instance_valid(_splash) and _splash.visible)
	_board.pan_enabled = not modal_open and not focus is LineEdit and not focus is TextEdit
	if _playing and _speed_multiplier > 0.0:
		_clock_cursor = minf(_clock_cursor + delta * _speed_multiplier, _timeline.max_value)
		_timeline.value = _clock_cursor
		_board.queue_redraw()
		if _clock_cursor >= _timeline.max_value:
			_playing = false
			_play_button.text = "播放"

func _input(event: InputEvent) -> void:
	if event is InputEventKey:
		var key: InputEventKey = event as InputEventKey
		if key.pressed and not key.echo and key.keycode == KEY_ESCAPE and not _files.visible:
			_cancel()
			get_viewport().set_input_as_handled()

func _unhandled_key_input(event: InputEvent) -> void:
	if _files.visible or _industrial_overlay.visible or _blueprint_overlay.visible or _brief_overlay.visible or _settings_overlay.visible or _tech_overlay.visible or _studio_overlay.visible or _guide_overlay.visible or _compliance_overlay.visible or _selection_overlay.visible or _base_config_overlay.visible or _workspace_overlay.visible or _detail_overlay.visible or (is_instance_valid(_splash) and _splash.visible):
		return
	if not event is InputEventKey:
		return
	var key: InputEventKey = event as InputEventKey
	if not key.pressed or key.echo:
		return
	var handled: bool = true
	if key.ctrl_pressed:
		match key.keycode:
			KEY_C: _copy_selection()
			KEY_V: _paste_selection()
			KEY_S: _open_blueprints(true)
			KEY_R: _board.rotate_camera()
			KEY_Y: _redo()
			KEY_Z:
				if key.shift_pressed:
					_redo()
				else:
					_undo()
			_: handled = false
	elif key.keycode >= KEY_1 and key.keycode <= KEY_8:
		_set_work_phase(0)
		_choose_slot(key.keycode - KEY_1)
	else:
		match key.keycode:
			KEY_Z:
				_set_work_phase(0)
				_toggle_catalog()
			KEY_E:
				_set_work_phase(0)
				_choose_tool(Mode.BELT)
			KEY_Q:
				_set_work_phase(0)
				_choose_tool(Mode.PIPE)
			KEY_X:
				_set_work_phase(0)
				_choose_tool(Mode.BATCH)
			KEY_F, KEY_DELETE: _stow()
			KEY_F1: _toggle_blueprints()
			KEY_F2: _cycle_layer()
			KEY_F9: _open_workspace_overview(0)
			KEY_F10: _toggle_brief()
			KEY_F11: _toggle_fullscreen()
			KEY_HOME: _board.fit_whole_base()
			KEY_M: _begin_move()
			KEY_R: _rotate()
			KEY_TAB: _switch_state()
			_: handled = false
	if handled:
		get_viewport().set_input_as_handled()

func _choose_tool(mode: Mode) -> void:
	if _mode == mode:
		_cancel_tool()
		return
	_catalog_panel.hide()
	_begin_tool(mode)

func _begin_tool(mode: Mode) -> void:
	_mode = mode
	_source = {}
	_existing_route = {}
	_wire_base = {}
	_last_wire_cell = Vector2i(-300, -300)
	_last_terminal = {}
	_preview = {}
	_board.wire_points = PackedVector2Array()
	_board.ghost_devices = []
	_board.ghost_routes = []
	_board.hidden_sources = []
	_board.frame_mode = mode == Mode.BATCH
	_board.aiming_tool = mode in [Mode.PLACE, Mode.BELT, Mode.PIPE, Mode.MOVE, Mode.STAMP]
	_board.route_medium = _medium() if mode in [Mode.BELT, Mode.PIPE] else ""
	_board.highlight_bus_snap = mode == Mode.PLACE and _tool in ["unloader_1", "loader_1"]
	_refresh_inspector()
	_update_tools()
	_board.queue_redraw()

func _navigation_hint() -> String:
	return "拖动时间轴查看设备状态" if _player.visible else "滚轮缩放    ·    中键平移    ·    Z 建造"

func _update_tools() -> void:
	for raw: Variant in _tool_buttons:
		var button: Button = _tool_buttons[raw] as Button
		button.set_pressed_no_signal((raw as int) == _mode)
	var hint_banner: String = ""
	match _mode:
		Mode.SELECT:
			_tool_label.text = "M 移动  ·  Ctrl+C 复制  ·  F 收纳  ·  右键设备可操作" if not _selection.is_empty() else _navigation_hint()
		Mode.BATCH:
			_tool_label.text = "拖动框选" if _selection.is_empty() else "%d 项已选 · 点击上方胶囊分析/隔离调试" % _selection.size()
			hint_banner = "框选模式：左键拖框选中区域（Shift 追加）" if _selection.is_empty() else "已框选 %d 项：使用上方胶囊自动分析或隔离调试" % _selection.size()
		Mode.BELT, Mode.PIPE:
			var tool: String = "传送带" if _mode == Mode.BELT else "流体管道"
			var phase_txt: String = "点选设备输出口或拖线" if _source.is_empty() else "点选终点输入口 · R 切换转弯"
			_tool_label.text = "%s · %s" % [tool, phase_txt]
			hint_banner = "正在铺设%s：%s" % [tool, phase_txt]
		Mode.PLACE:
			var definition: Dictionary = _definitions.get(_tool, {}) as Dictionary
			var dname: String = str(definition.get("name", ""))
			if _tool == "gas_pump_1" and _include_vent:
				dname = ("惰气矿" if _resource_kind_idx == 1 else "息壤气矿") + " · AIC 外放置"
			_tool_label.text = "%s  ·  R 旋转" % dname
			hint_banner = "正在放置：%s · R 旋转 · Shift 连放" % dname
		Mode.MOVE:
			_tool_label.text = "移动中 · R 旋转 · Esc 取消"
			hint_banner = "移动设备中：点击目标格落下 · R 旋转"
		Mode.STAMP:
			_tool_label.text = "模块摆放 · R 旋转 · Esc 取消"
			hint_banner = "放置模块中：点击落点 · R 旋转"
		Mode.RESOURCE:
			var rnames: Array[String] = ["息壤气矿", "惰气矿", "富矿脉", "活水水源"]
			var rn: String = rnames[_resource_kind_idx % 4]
			_tool_label.text = "放置 %s · 再点气矿切换" % rn
			hint_banner = "资源点工具：%s · 点画布放置/移除" % rn

	if is_instance_valid(_mode_banner):
		var show_mode_banner: bool = not hint_banner.is_empty() and not _batch_bar.visible
		if show_mode_banner:
			_mode_banner_label.text = hint_banner
			_sim_banner.hide()
			if not _mode_banner.visible:
				UiMotion.reveal_banner(_mode_banner)
		else:
			_mode_banner.hide()

func _cancel() -> void:
	if _industrial_overlay.visible:
		_industrial_page.close()
		return
	if is_instance_valid(_splash) and _splash.visible:
		_splash._dismiss("skip")
	elif _compliance_overlay.visible:
		_compliance_overlay.hide()
	elif _base_config_overlay.visible:
		_base_config_overlay.hide()
	elif _workspace_overlay.visible:
		_workspace_overlay.hide()
		_sync_work_phase_tabs(1 if _work_phase == 1 else 0)
	elif _selection_overlay.visible:
		_selection_overlay.hide()
	elif _settings_overlay.visible:
		_settings_overlay.hide()
	elif _tech_overlay.visible:
		_tech_overlay.hide()
	elif _studio_overlay.visible:
		_studio_overlay.hide()
	elif _guide_overlay.visible:
		_guide_overlay.hide()
	elif _brief_overlay.visible:
		_brief_overlay.hide()
		_sync_work_phase_tabs(1 if _work_phase == 1 else 0)
	elif _blueprint_overlay.visible:
		_blueprint_overlay.hide()
	elif _detail_overlay.visible:
		_detail_overlay.hide()
	elif _catalog_panel.visible:
		_catalog_panel.hide()
		_catalog_panel.set_target_slot(-1)
		_sync_bottom_dock()
	elif _mode != Mode.SELECT:
		_cancel_tool()
	else:
		_dismiss_inspector()

func _cancel_tool() -> void:
	var return_to_batch: bool = _mode in [Mode.MOVE, Mode.STAMP] and _selection.size() > 1
	_board.reset_gesture()
	_begin_tool(Mode.BATCH if return_to_batch else Mode.SELECT)
	_sync_board()

func _dismiss_inspector() -> void:
	_selection.clear()
	_show_diagnosis = false
	_sync_board()

func _toggle_catalog() -> void:
	if _catalog_panel.visible:
		_catalog_panel.hide()
		_catalog_panel.set_target_slot(-1)
		_sync_bottom_dock()
		UiMotion.reveal_dock(_build_dock_panel)
	else:
		_catalog_panel.set_pinned_slots(_slots)
		_catalog_panel.visible = true
		_sync_bottom_dock()
		UiMotion.reveal_drawer(_catalog_panel, not (_ui_settings.get("bottom_build_bar", true) as bool))
		_catalog_panel.focus_search()

func _open_catalog_for_slot(slot_idx: int) -> void:
	_catalog_panel.set_target_slot(slot_idx)
	_catalog_panel.set_pinned_slots(_slots)
	if not _catalog_panel.visible:
		_catalog_panel.visible = true
		_sync_bottom_dock()
		UiMotion.reveal_drawer(_catalog_panel, not (_ui_settings.get("bottom_build_bar", true) as bool))
	_catalog_panel.focus_search()

func _choose_slot(index: int) -> void:
	if index >= 0 and index < _slots.size() and not _slots[index].is_empty():
		_place(_slots[index])
	else:
		_open_catalog_for_slot(index)

func _clear_slot(index: int) -> void:
	if index >= 0 and index < _slots.size():
		_slots[index] = ""
		UiSfx.play("tap")
		_refresh_slots()
		_notice("已清空快捷槽 %d" % (index + 1), WorkbenchStyle.MUTED)

func _slot_input(event: InputEvent, index: int) -> void:
	if event is InputEventMouseButton:
		var mouse: InputEventMouseButton = event as InputEventMouseButton
		if mouse.button_index == MOUSE_BUTTON_RIGHT and mouse.pressed:
			_clear_slot(index)
			_slot_buttons[index].accept_event()

func _pin(id: String, target_slot: int = -1) -> void:
	if _slots.has(id):
		_notice("已在快捷栏中")
		return
	var index: int = target_slot if (target_slot >= 0 and target_slot < _slots.size()) else _slots.find("")
	if index < 0:
		index = _slots.size() - 1
	_slots[index] = id
	UiSfx.play("place")
	_refresh_slots()
	_notice("已加入快捷槽 %d" % (index + 1), WorkbenchStyle.ACCENT)

func _unpin(id: String) -> void:
	var idx: int = _slots.find(id)
	if idx >= 0:
		_clear_slot(idx)

func _cycle_layer() -> void:
	_layer = (_layer + 1) % LAYERS.size()
	if is_instance_valid(_layer_button):
		_layer_button.text = LAYERS[_layer] + " F2"
	_board.layer = _layer
	_board.queue_redraw()
	_notice("物流图层：" + LAYERS[_layer], WorkbenchStyle.PIPE)

func _place(id: String) -> void:
	_include_vent = false
	if id in ["log_hongs_bus", "log_hongs_bus_source"] and _layout.get("region") != "wuling":
		_notice("谷地使用外环存取线，请在「尺寸」中配置。", WorkbenchStyle.BELT)
		return
	if not _definitions.has(id):
		return
	_set_work_phase(0)
	_catalog_panel.hide()
	_catalog_panel.set_target_slot(-1)
	_sync_bottom_dock()
	_rotation = 0
	_tool = id
	_begin_tool(Mode.PLACE)
	_aim(_cursor_cell, _cursor)

func _rotate() -> void:
	if _mode in [Mode.BELT, Mode.PIPE]:
		_vertical = not _vertical
		_last_wire_cell = Vector2i(-300, -300)
	elif _mode in [Mode.PLACE, Mode.MOVE, Mode.STAMP]:
		if _mode != Mode.PLACE:
			var box: Rect2i = _module.get("rect", Rect2i()) as Rect2i
			var height: int = box.size.y if _rotation % 2 == 0 else box.size.x
			_grab = Vector2i(height - 1 - _grab.y, _grab.x)
		_rotation = posmod(_rotation + 1, 4)
	elif _mode == Mode.SELECT and _selection.size() == 1:
		_rotate_selected()
		return
	_aim(_cursor_cell, _cursor)

func _rotate_selected() -> void:
	if _selection.is_empty():
		return
	var id: String = _selection[0]
	var orig: Dictionary = _device(id)
	if orig.is_empty():
		return
	var updated: Dictionary = orig.duplicate(true)
	updated["rotation"] = posmod((orig.get("rotation", 0) as int) + 1, 4)
	var base_without: Dictionary = LayoutData.stow(_layout, [id])
	var allow_draft: bool = _ui_settings.get("allow_draft_placement", false) as bool
	if not BoardGeometry.placement_allowed(base_without, _definitions, updated) and not allow_draft:
		UiSfx.play("warn")
		_notice("旋转后与其他设备或边界冲突", WorkbenchStyle.ALERT)
		return
	UiSfx.play("place")
	_change(LayoutData.replace(_layout, "devices", updated), _selection)

func _switch_state() -> void:
	if _mode in [Mode.BATCH, Mode.SELECT] and not _selection.is_empty():
		var selected: Array[Dictionary] = []
		for id: String in _selection:
			var device: Dictionary = _device(id)
			if not device.is_empty():
				selected.append(device)
		if selected.is_empty():
			return
		var enable: bool = true
		for target: Dictionary in selected:
			if target.get("enabled", true) as bool:
				enable = false
				break
		var updates: Dictionary = {}
		for target: Dictionary in selected:
			var device: Dictionary = target.duplicate(true)
			device["enabled"] = enable
			updates[device.get("id")] = device
		var draft: Dictionary = _layout.duplicate(true)
		var devices: Array[Dictionary] = LayoutData.records(draft.get("devices"))
		for index: int in range(devices.size()):
			if updates.has(devices[index].get("id")):
				devices[index] = updates[devices[index].get("id")] as Dictionary
		draft["devices"] = devices
		_change(draft, _selection)

func _new_device(origin: Vector2i) -> Dictionary:
	var marker: Dictionary = LayoutData.new_device("", _tool, origin, _rotation)
	if _tool in ["unloader_1", "loader_1", "sp_hub_1", "sp_sub_hub_1"] and not _workspace.is_empty():
		marker["store"] = "regional"
	return marker

func _aim(cell: Vector2i, cursor: Vector2) -> void:
	_cursor_cell = cell
	_cursor = cursor
	if _mode == Mode.PLACE:
		if _tool in ["unloader_1", "loader_1"]:
			var auto_r: int = _auto_bus_rotation(_tool, cell)
			if auto_r >= 0:
				_rotation = auto_r
		var staged: Dictionary = _new_device(cell)
		_board.ghost_devices = [staged]
		_board.ghost_allowed = BoardGeometry.placement_allowed(_layout, _definitions, staged)
	elif _mode in [Mode.MOVE, Mode.STAMP]:
		_preview = LayoutModules.shift(_module, _definitions, cell - _grab, _rotation)
		_board.ghost_devices = LayoutData.records(_preview.get("devices"))
		_board.ghost_routes = LayoutData.records(_preview.get("routes"))
		_board.ghost_allowed = LayoutModules.allowed(_moving_base, _preview, _definitions)
	elif _mode in [Mode.BELT, Mode.PIPE] and not _source.is_empty():
		_preview_wire(cell, cursor)
	_board.queue_redraw()

func _canvas_clicked(cell: Vector2i, cursor: Vector2) -> void:
	match _mode:
		Mode.SELECT:
			var id: String = _board.element_at(cell)
			var vent := LayoutData.vent_at(_layout, Rect2i(cell,Vector2i.ONE))
			if not vent.is_empty() and (id.is_empty() or Input.is_key_pressed(KEY_ALT)):
				_inspect_vent(str(vent.id))
				return
			_selection.assign([id] if not id.is_empty() else [])
			_show_diagnosis = false
			_sync_board()
			if not id.is_empty() and not _device(id).is_empty() and not _in_verify_mode and not _capture_mode:
				_open_device_detail(id)
		Mode.BATCH:
			var id: String = _board.element_at(cell)
			if id.is_empty():
				_selection.clear()
			elif _selection.has(id):
				_selection.erase(id)
			else:
				_selection.append(id)
			_sync_board()
		Mode.PLACE:
			_place_at(cell)
		Mode.BELT, Mode.PIPE:
			_wire_clicked(cell, cursor)
		Mode.MOVE, Mode.STAMP:
			_drop_module(cell)
		Mode.RESOURCE:
			_toggle_resource_at(cell)

func _on_canvas_context(_cell: Vector2i, element_id: String, screen_pos: Vector2) -> void:
	if element_id.is_empty():
		return
	if not _selection.has(element_id):
		_selection.assign([element_id])
		_sync_board()
	var menu: PopupMenu = PopupMenu.new()
	var is_dev: bool = not _device(element_id).is_empty()
	if is_dev:
		menu.add_item("↻ 顺时针旋转 (R)", 0)
		menu.add_item("✥ 移动位置 (M)", 1)
		menu.add_item("⧉ 复制模块 (Ctrl+C)", 2)
		menu.add_item("⏻ 启用 / 停用 (Tab)", 3)
		menu.add_item("✕ 收纳移除 (F)", 4)
	else:
		menu.add_item("✕ 收纳线路 (F)", 4)
	menu.id_pressed.connect(func(action_id: int) -> void:
		match action_id:
			0: _rotate_selected()
			1: _begin_move()
			2: _copy_selection()
			3: _switch_state()
			4: _stow()
	)
	menu.popup_hide.connect(menu.queue_free)
	add_child(menu)
	menu.position = Vector2i(screen_pos)
	menu.popup()

func _select_frame(box: Rect2i, extend: bool) -> void:
	if not extend:
		_selection.clear()
	for device: Dictionary in LayoutData.records(_layout.get("devices", [])):
		var shape: Rect2i = BoardGeometry.device_rect(device, _definitions.get(device.get("definition"), {}) as Dictionary)
		if box.intersects(shape):
			_select(device.get("id", "") as String)
	for route: Dictionary in LayoutData.records(_layout.get("routes", [])):
		for point: Dictionary in LayoutData.records(route.get("cells", [])):
			if box.has_point(LayoutData.point(point)):
				_select(route.get("id", "") as String)
				break
	_sync_board()

func _select(id: String) -> void:
	if not id.is_empty() and not _selection.has(id):
		_selection.append(id)

func _drag_begin(cell: Vector2i) -> void:
	var id: String = _board.element_at(cell)
	if _device(id).is_empty():
		return
	if not _selection.has(id):
		_selection.assign([id])
		_sync_board()
	_prepare_move(cell)

func _drag_end(cell: Vector2i) -> void:
	if _mode == Mode.MOVE:
		_drop_module(cell)

func _begin_move() -> void:
	_prepare_move(_cursor_cell)

func _prepare_move(anchor: Vector2i) -> void:
	# 移动不携带下游线路（游戏口径），复制/框选仍携带。
	var module: Dictionary = LayoutModules.capture(_layout, _definitions, _selection, false)
	if module.is_empty():
		if not _selection.is_empty():
			_notice("请选择线路的起点设备", WorkbenchStyle.BELT)
		return
	_module = module
	_module_stores = {}
	_moving_base = LayoutModules.detach(_layout, _selection)
	var box: Rect2i = module.get("rect", Rect2i()) as Rect2i
	_grab = anchor - box.position if box.has_point(anchor) else Vector2i(box.size * 0.5)
	_rotation = 0
	_begin_tool(Mode.MOVE)
	_board.hidden_sources = _selection.duplicate()
	_aim(_cursor_cell, _cursor)

func _copy_selection() -> void:
	var module: Dictionary = LayoutModules.capture(_layout, _definitions, _selection)
	if module.is_empty():
		if not _selection.is_empty():
			_notice("请选择线路的起点设备", WorkbenchStyle.BELT)
		return
	_clipboard = module
	_start_stamp(module, {})

func _paste_selection() -> void:
	if not _clipboard.is_empty():
		_start_stamp(_clipboard, {})

func _start_stamp(module: Dictionary, stores: Dictionary) -> void:
	_module = module
	_module_stores = stores
	_moving_base = _layout
	var box: Rect2i = module.get("rect", Rect2i()) as Rect2i
	_grab = Vector2i(box.size * 0.5)
	_rotation = 0
	_begin_tool(Mode.STAMP)
	_aim(_cursor_cell, _cursor)

func _place_at(cell: Vector2i) -> void:
	var seeded: Dictionary = _new_device(cell)
	var allowed: bool = BoardGeometry.placement_allowed(_layout, _definitions, seeded)
	if _tool == "gas_pump_1" and not allowed:
		_notice("气矿需在 AIC 外侧网格放置，留出完整 3×3 空地", WorkbenchStyle.ALERT)
		return
	var allow_draft: bool = _ui_settings.get("allow_draft_placement", false) as bool
	if not allowed and not allow_draft:
		UiSfx.play("warn")
		_notice("重叠或超出区域（可在设置开启草稿摆放）", WorkbenchStyle.ALERT)
		return
	var id: String = _next_id("dev")
	seeded["id"] = id
	UiSfx.play("place")
	var changed := LayoutData.replace(_layout,"devices",seeded)
	if _tool == "gas_pump_1" and _include_vent and LayoutData.vent_at(_layout,Rect2i(cell,Vector2i(3,3))).is_empty():
		var nodes := LayoutData.records(_layout.get("resourceNodes",[]))
		nodes.append(LayoutData.gas_node(_next_id("res"),cell+Vector2i.ONE,"item_gas_inert" if _resource_kind_idx==1 else "item_gas_xiranite",20))
		changed["resourceNodes"] = nodes
	_change(changed,[id])
	_board.trigger_spawn_anim(id)
	if not allowed:
		_notice("草稿暂存：存在冲突，运行前将强制合规检查", WorkbenchStyle.BELT)
	if Input.is_physical_key_pressed(KEY_SHIFT):
		_aim(cell, _cursor)
	else:
		_begin_tool(Mode.SELECT)

func _drop_module(cell: Vector2i) -> void:
	_aim(cell, _cursor)
	var allow_draft: bool = _ui_settings.get("allow_draft_placement", false) as bool
	var gas_move := LayoutData.records(_preview.get("devices", [])).any(func(dev: Dictionary) -> bool: return dev.get("definition") == "gas_pump_1")
	if not _board.ghost_allowed and (not allow_draft or gas_move):
		_notice("重叠或超出区域（可在设置开启草稿摆放）", WorkbenchStyle.ALERT)
		return
	var stamp: bool = _mode == Mode.STAMP
	var placed: Dictionary = LayoutModules.place(_moving_base, _preview, _next_id, stamp)
	var draft: Dictionary = placed.get("layout", {}) as Dictionary
	var chosen: Array[String] = []
	chosen.assign(placed.get("selected", []) as Array)
	if stamp and not _module_stores.is_empty():
		var stores: Dictionary = draft.get("warehouses", {}) as Dictionary
		stores.merge(_module_stores, false)
		draft["warehouses"] = stores
	_change(draft, chosen)
	if not _board.ghost_allowed:
		_notice("草稿暂存：运行前将强制合规检查", WorkbenchStyle.BELT)
	if stamp and Input.is_physical_key_pressed(KEY_SHIFT):
		_moving_base = _layout
		_aim(cell, _cursor)
	else:
		_begin_tool(Mode.BATCH if chosen.size() > 1 else Mode.SELECT)

func _medium() -> String:
	return "Belt" if _mode == Mode.BELT else "Pipe"

func _wire_drag(cell: Vector2i, cursor: Vector2) -> void:
	if _source.is_empty():
		_pick_wire_origin(cell, cursor)

func _wire_clicked(cell: Vector2i, cursor: Vector2) -> void:
	if _source.is_empty():
		_pick_wire_origin(cell, cursor)
		return
	_preview_wire(cell, cursor)
	if _preview.is_empty():
		_notice("无法连通", WorkbenchStyle.ALERT)
		return
	var id: String = _preview.get("id", "") as String
	if id.is_empty():
		id = _next_id("wire")
	var committed: Dictionary = _preview.duplicate(true)
	committed["id"] = id
	UiSfx.play("place")
	_change(LayoutData.replace(_layout, "routes", committed), [id])
	_begin_tool(_mode)

func _pick_wire_origin(cell: Vector2i, cursor: Vector2) -> void:
	var port: Dictionary = _board.readable_port(cursor, "Output", _medium())
	var route: Dictionary = _route(_board.element_at(cell))
	if not port.is_empty():
		for existing: Dictionary in LayoutData.records(_layout.get("routes", [])):
			if existing.get("from") == port.get("ref"):
				route = existing
				break
	if not route.is_empty():
		if route.get("medium") != _medium():
			_notice("请选择同类线路", WorkbenchStyle.BELT)
			return
		var cells: Array[Dictionary] = LayoutData.records(route.get("cells", []))
		if cells.is_empty():
			return
		var path_id: String = route.get("id", "") as String
		_existing_route = route.duplicate(true)
		if not port.is_empty():
			_existing_route["cells"] = []
		elif route.get("to") != null:
			for index: int in range(cells.size()):
				if LayoutData.point(cells[index]) == cell:
					_existing_route["cells"] = cells.slice(0, index + 1)
					break
		_wire_base = LayoutData.stow(_layout, [path_id])
		_source = _world_output(route.get("from", {}) as Dictionary)
	elif not port.is_empty():
		_existing_route = {}
		_wire_base = _layout
		_source = port
	if _source.is_empty():
		_notice("选择输出口或开放末端", WorkbenchStyle.BELT)
		return
	_update_tools()
	_preview_wire(cell, cursor)
	_board.queue_redraw()

func _world_output(ref: Dictionary) -> Dictionary:
	var device: Dictionary = _device(ref.get("device", "") as String)
	var definition: Dictionary = _definitions.get(device.get("definition"), {}) as Dictionary
	for port: Dictionary in BoardGeometry.ports(device, definition):
		if port.get("ref") == ref:
			return port
	return {}

func _preview_wire(cell: Vector2i, cursor: Vector2) -> void:
	var terminal: Dictionary = _board.readable_port(cursor, "Input", _medium())
	if cell == _last_wire_cell and terminal == _last_terminal:
		return
	_last_wire_cell = cell
	_last_terminal = terminal
	_preview = {}
	var from_cell: Vector2i = _source.get("cell", Vector2i.ZERO) as Vector2i
	var start: Vector2i = from_cell + (_source.get("step", Vector2i.ZERO) as Vector2i)
	var tail: Array[Dictionary] = LayoutData.records(_existing_route.get("cells", []))
	var prefix: Array[Vector2i] = []
	if not tail.is_empty():
		start = LayoutData.point(tail.back())
		for index: int in range(tail.size() - 1):
			prefix.append(LayoutData.point(tail[index]))
	var end: Vector2i = cell
	var direct: bool = false
	if not terminal.is_empty():
		var target_cell: Vector2i = terminal.get("cell", Vector2i.ZERO) as Vector2i
		end = target_cell + (terminal.get("step", Vector2i.ZERO) as Vector2i)
		direct = tail.is_empty() and target_cell == start and end == from_cell
	var used_target: bool = not terminal.is_empty() and _is_input_used(terminal.get("ref", {}) as Dictionary)
	var segment: Array[Vector2i] = []
	if not direct and not used_target:
		segment = BoardGeometry.path(_wire_base, _definitions, start, end, _vertical, prefix, _mode == Mode.PIPE)
	var valid: bool = not used_target and (direct or not segment.is_empty())
	var full: Array[Vector2i] = prefix.duplicate()
	full.append_array(segment)
	var max_length: int = 110 if _mode == Mode.BELT else 80
	valid = valid and full.size() <= max_length
	_board.wire_ink = FactoryCanvas.WireInk.REJECTED if not valid else FactoryCanvas.WireInk.READY if not terminal.is_empty() else FactoryCanvas.WireInk.OPEN
	_board.wire_points = PackedVector2Array([BoardGeometry.point_for(_source)])
	for position_here: Vector2i in full:
		_board.wire_points.append(Vector2(position_here) + Vector2(0.5, 0.5))
	if not terminal.is_empty():
		_board.wire_points.append(BoardGeometry.point_for(terminal))
	elif not valid:
		_board.wire_points.append(Vector2(cell) + Vector2(0.5, 0.5))
	if valid:
		var data: Array[Dictionary] = []
		for position_here: Vector2i in full:
			data.append(LayoutData.json_cell(position_here))
		_preview = {"id": _existing_route.get("id", ""), "medium": _medium(), "from": _source.get("ref"),
			"to": terminal.get("ref"), "cells": data, "level": _existing_route.get("level", 0),
			"phaseMs": _existing_route.get("phaseMs", 0)}

func _is_input_used(ref: Dictionary) -> bool:
	for route: Dictionary in LayoutData.records(_wire_base.get("routes", [])):
		if route.get("to") == ref:
			return true
	return false

func _next_id(prefix: String) -> String:
	_serial += 1
	var candidate: String = "%s-%04d" % [prefix, _serial]
	while not _device(candidate).is_empty() or not _route(candidate).is_empty():
		_serial += 1
		candidate = "%s-%04d" % [prefix, _serial]
	return candidate

func _update_field(id: String, key: String, value: Variant, refresh_panel: bool) -> void:
	var device: Dictionary = _device(id).duplicate(true)
	if not device.is_empty() and device.get(key) != value:
		device[key] = value
		if key == "recipeGroup":
			device["recipeIds"] = []
		_change(LayoutData.replace(_layout, "devices", device), _selection, refresh_panel)

func _stow() -> void:
	if _selection.is_empty():
		return
	UiSfx.play("remove")
	_change(LayoutData.stow(_layout, _selection), [])
	_begin_tool(Mode.BATCH if _mode == Mode.BATCH else Mode.SELECT)

func _change(layout: Dictionary, selection: Array[String], refresh_panel: bool = true) -> void:
	_history.push(_layout, _selection)
	_set_layout(layout, selection, refresh_panel)

func _set_layout(layout: Dictionary, selection: Array[String], refresh_panel: bool = true) -> void:
	_revision += 1
	_layout = LayoutData.upgrade_gas(layout)
	_workspace_sim = {}
	_selection = selection.duplicate()
	_result = {}
	_isolated = false
	_diagnosis = {}
	_show_diagnosis = false
	_running = false
	_run_button.disabled = false
	_run_button.text = "▶ 运行仿真"
	_playing = false
	if is_instance_valid(_sim_banner):
		_sim_banner.hide()
	_board.statuses = {}
	_board.line_items.clear()
	_board.blocked_lines.clear()
	_sync_bottom_dock()
	_sync_board(refresh_panel)

func _undo() -> void:
	_restore_history(_history.undo(_layout, _selection))

func _redo() -> void:
	_restore_history(_history.redo(_layout, _selection))

func _restore_history(entry: Dictionary) -> void:
	if entry.is_empty():
		return
	var chosen: Array[String] = []
	chosen.assign(entry.get("selection", []) as Array)
	_begin_tool(Mode.SELECT)
	_set_layout(entry.get("layout", {}) as Dictionary, chosen)

func _toggle_blueprints() -> void:
	if _blueprint_overlay.visible:
		_blueprint_overlay.hide()
	else:
		_open_blueprints(false)

func _open_blueprints(focus_name: bool) -> void:
	_close_all_overlays()
	UiMotion.pop_open(_blueprint_overlay, _blueprints)
	var can_save: bool = not LayoutModules.capture(_layout, _definitions, _selection).is_empty()
	_blueprints.display(_examples, can_save, focus_name)

func _open_industrial(data: Dictionary = {}) -> void:
	_close_all_overlays()
	_playing = false
	UiMotion.pop_open(_industrial_overlay, _industrial_page)
	var labels := _definitions.duplicate()
	labels.merge(_items)
	_industrial_page.display(labels,data)

func _open_layout(layout: Dictionary) -> void:
	_blueprint_overlay.hide()
	_cancel_tool()
	if not _workspace.is_empty():
		_sync_active_base_into_workspace()
		_resume_region = str(_workspace["region"])
		_regions[_resume_region] = {"workspace": _workspace, "active": _active_base_id, "sim": _workspace_sim}
		_workspace = {}
		_active_base_id = ""
		_history = EditorHistory.new()
		_refresh_base_tabs()
		_region_switch.text = "返回基地"
	_options["changes"] = []
	_options["seconds"] = _ui_settings.get("seconds", DEFAULT_SECONDS)
	_change(layout.duplicate(true), [])
	_board.fit()

func _stamp_blueprint(layout: Dictionary) -> void:
	var ids: Array[String] = []
	for device: Dictionary in LayoutData.records(layout.get("devices", [])):
		ids.append(device.get("id", "") as String)
	var module: Dictionary = LayoutModules.capture(layout, _definitions, ids)
	if not module.is_empty():
		_blueprint_overlay.hide()
		_set_work_phase(0)
		_start_stamp(module, layout.get("warehouses", {}) as Dictionary)

func _save_layout(label: String) -> void:
	var saved: Dictionary = _layout.duplicate(true)
	if not label.strip_edges().is_empty():
		saved["name"] = label.strip_edges()
	_save_to_shelf(saved)

func _save_selection(label: String) -> void:
	var module: Dictionary = LayoutModules.capture(_layout, _definitions, _selection)
	if not module.is_empty():
		var name_here: String = label.strip_edges() if not label.strip_edges().is_empty() else "新蓝图"
		_save_to_shelf(LayoutModules.as_layout(module, _layout, name_here, _definitions))

func _save_to_shelf(layout: Dictionary) -> void:
	if BlueprintShelf.save(layout):
		_blueprints.display(_examples, not _selection.is_empty(), false)
		_notice("已保存到蓝图库", WorkbenchStyle.OK)
	else:
		_notice("保存失败", WorkbenchStyle.ALERT)

func _browse(action: FileAction) -> void:
	_file_action = action
	_files.file_mode = FileDialog.FILE_MODE_OPEN_FILE if action == FileAction.IMPORT else FileDialog.FILE_MODE_SAVE_FILE
	_files.title = ["导入布局", "导出布局", "导出报告"][action]
	if action != FileAction.IMPORT:
		_files.current_file = "aic-layout.json" if action == FileAction.EXPORT else "aic-report.json"
	_files.popup_centered(Vector2i(740, 476))

func _file_selected(path: String) -> void:
	if _file_action == FileAction.IMPORT:
		var draft: Dictionary = LayoutData.read(path)
		_request += 1
		_blueprint_import_request = -1
		if draft.has("schemaVersion") and draft.has("entities"):
			_blueprint_import_request = _request
			preload("res://apis/blueprint/normalize_industrial_blueprint_request.gd").send(_transport, _blueprint_import_request, draft)
			_notice("正在检查蓝图格式和槽位连接", WorkbenchStyle.MUTED)
		elif _usable_layout(draft):
			_open_layout(draft)
		else:
			_notice("布局格式或版本无效", WorkbenchStyle.ALERT)
		return
	var contents: Dictionary = _layout if _file_action == FileAction.EXPORT else {
		"layout": _layout, "revision": _revision, "simulation": _result, "diagnosis": _diagnosis,
		"options": _options, "workspaceSimulation": _workspace_sim, "isolated": _isolated}
	var saved: bool = BlueprintShelf.write(path, contents)
	_notice("已导出" if saved else "写入失败", WorkbenchStyle.MUTED if saved else WorkbenchStyle.ALERT)

func _usable_layout(value: Dictionary) -> bool:
	if value.get("schema") != 1 or value.get("ruleVersion") != _catalog.get("version"):
		return false
	var width: int = value.get("width", 0) as int
	var height: int = value.get("height", 0) as int
	if width < 1 or height < 1 or width > 128 or height > 128 or not value.get("devices") is Array or not value.get("routes") is Array or not value.get("warehouses") is Dictionary:
		return false
	var ids: Dictionary = {}
	var devices: Array[Dictionary] = LayoutData.records(value.get("devices"))
	var routes: Array[Dictionary] = LayoutData.records(value.get("routes"))
	if devices.size() > 512 or routes.size() > 1024 or devices.size() != (value.get("devices") as Array).size() or routes.size() != (value.get("routes") as Array).size():
		return false
	for device: Dictionary in devices:
		var id: String = device.get("id", "") as String
		if id.is_empty() or ids.has(id) or not _definitions.has(device.get("definition")):
			return false
		if not device.get("at") is Dictionary or not device.get("inputStock") is Dictionary or not device.get("outputStock") is Dictionary or not device.get("recipeIds") is Array:
			return false
		ids[id] = true
	for wire: Dictionary in routes:
		var id: String = wire.get("id", "") as String
		if id.is_empty() or ids.has(id) or not wire.get("from") is Dictionary or not wire.get("cells") is Array:
			return false
		ids[id] = true
	return true

func _request_token() -> int:
	_request += 1
	_pending_request = _request
	_pending_revision = _revision
	return _pending_request

func _simulation_layout(layout: Dictionary) -> Dictionary:
	var copy := layout.duplicate()
	var devices: Array[Dictionary] = []
	for original: Dictionary in LayoutData.records(layout.get("devices",[])):
		var device := original.duplicate()
		if _recipes.has(device.get("definition")):
			device["recipeIds"] = []
		devices.append(device)
	copy["devices"] = devices
	return copy

func _simulation_workspace() -> Dictionary:
	var copy := _workspace.duplicate()
	var bases: Array[Dictionary] = []
	for original: Dictionary in LayoutData.records(_workspace.get("bases",[])):
		var base := original.duplicate()
		base["layout"] = _simulation_layout(base.layout as Dictionary)
		bases.append(base)
	copy["bases"] = bases
	return copy

func _diagnose() -> void:
	if _running:
		return
	DiagnoseBlueprintRequest.send(_transport, _request_token(), _simulation_layout(_layout))
	_notice("检查中")

func _simulate() -> void:
	if _running:
		return
	var local_issues: Array[Dictionary] = _local_compliance_issues()
	if not local_issues.is_empty():
		UiSfx.play("warn")
		_compliance_dialog.display(local_issues)
		UiMotion.pop_open(_compliance_overlay, _compliance_dialog)
		_notice("运行前合规检查未通过（%d 项冲突）" % local_issues.size(), WorkbenchStyle.ALERT)
		return
	UiSfx.play("scan")
	_board.trigger_scan_sweep()
	if not _workspace.is_empty() and not _in_verify_mode:
		_simulate_workspace()
		return
	_running = true
	_run_button.disabled = true
	_run_button.text = "◉ 推演中…"
	# 先报错再运行：毫秒级布局预检先行，拒绝项立刻弹合规框，不再等待长计算。
	_stream = {"samples": [], "frames": [], "prepared": false}
	_preflight = true
	DiagnoseBlueprintRequest.send(_transport, _request_token(), _simulation_layout(_layout))

func _simulate_workspace() -> void:
	if _running or _workspace.is_empty():
		return
	_sync_active_base_into_workspace()
	_running = true
	_run_button.disabled = true
	_run_button.text = "◉ 多基地推演…"
	SimulateWorkspaceRequest.send(_transport, _request_token(), _simulation_workspace(), _options)

func _show_sim_result_banner(summary_text: String, has_fault: bool, has_ws: bool) -> void:
	if not is_instance_valid(_sim_banner) or _batch_bar.visible or _mode_banner.visible:
		return
	_sim_banner_label.text = summary_text
	_sim_banner_fault_btn.visible = has_fault
	_sim_banner_overview_btn.text = "◆ 全局总览" if has_ws else "◆ 工业简报"
	var accent: Color = WorkbenchStyle.ALERT if has_fault else WorkbenchStyle.OK
	_sim_banner.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(accent, Color("#131B1A", 0.96), 10))
	UiMotion.reveal_banner(_sim_banner)

func _on_response(operation: String, token: int, data: Dictionary, error: String) -> void:
	if _capture_mode:
		print("Capture response ", operation, " ", str(data.get("verdict", "")), " ", error)
	# 运行预检：毫秒级布局检查，拒绝项先报错；通过则发起流式仿真。
	# 该请求使用独立 token，不进入下方通用卫兵。
	if _preflight and operation == "DiagnoseBlueprintMessage":
		_preflight = false
		var verdict: String = str(data.get("verdict", ""))
		var pre_issues: Array[Dictionary] = LayoutData.records(data.get("issues", []))
		if verdict == "Rejected" or pre_issues.any(func(issue: Dictionary) -> bool: return issue.get("severity", "") == "Reject"):
			_running = false
			_run_button.disabled = false
			_run_button.text = "▶ 运行仿真"
			UiSfx.play("warn")
			_compliance_dialog.display(pre_issues)
			UiMotion.pop_open(_compliance_overlay, _compliance_dialog)
			_notice("运行前检查未通过（%d 项）" % pre_issues.size(), WorkbenchStyle.ALERT)
			_stream = {}
			return
		if not pre_issues.is_empty():
			_notice("预检提示 %d 项，运行中详见简报" % pre_issues.size(), WorkbenchStyle.BELT)
		var stream_token: int = _request_token()
		_transport.fetch("SimulateBlueprintStreamMessage", stream_token,
			{"revision": stream_token, "layout": _simulation_layout(_layout), "options": _options})
		return
	if operation == "NormalizeIndustrialBlueprintMessage":
		if token != _blueprint_import_request:
			return
		_blueprint_import_request = -1
		var import_error := error if not error.is_empty() else str(data.get("message", ""))
		if not import_error.is_empty():
			_notice(import_error, WorkbenchStyle.ALERT)
			return
		var blueprint := _dict(data.get("blueprint"))
		if data.get("revision") != token or blueprint.is_empty():
			_notice("蓝图导入结果缺少有效数据", WorkbenchStyle.ALERT)
			return
		_open_industrial(blueprint)
		return
	if operation == "GetCatalogMessage":
		_loaded_catalog = error.is_empty() and data.get("version") == _catalog.get("version")
		return
	if operation == "GetPresetsMessage":
		if error.is_empty():
			_presets_catalog = data
			_tech_page.set_catalog(data)
		return
	if operation == "GetWorkspaceDefaultsMessage":
		if not error.is_empty() or LayoutData.records(_dict(data.get("workspace")).get("bases", [])).is_empty():
			_splash.set_workspace_status("基地载入失败，可进入工作台查看本地示例", false)
			return
		if not _in_verify_mode:
			_workspace_templates = LayoutData.records(data.get("templates", []))
			var incoming: Dictionary = _dict(data.get("workspace"))
			if _revision > 0 or _running:
				var loaded: Array[Dictionary] = LayoutData.records(incoming.get("bases", []))
				if not loaded.is_empty():
					_regions["wuling"] = {"workspace": incoming, "active": loaded[0]["id"], "sim": {}}
					_region_switch.text = "返回基地"
					_region_switch.show()
					_splash.set_workspace_status("保留当前编辑    /    可从工作台切换至武陵", true)
				return
			_workspace = incoming
			var bases: Array[Dictionary] = LayoutData.records(_workspace.get("bases", []))
			if not bases.is_empty():
				_splash.set_workspace_status("%s    /    %d 座基地已就绪" % [str(_workspace.get("name", "")), bases.size()], true)
				_active_base_id = str(bases[0].get("id", ""))
				_layout = LayoutData.upgrade_gas((bases[0].get("layout", {}) as Dictionary).duplicate(true))
				_refresh_base_tabs()
				_sync_board()
				_board.fit()
				_sync_bottom_dock()
				_notice("已载入 %s（%d 座基地并行）" % [str(_workspace.get("name", "")), bases.size()], WorkbenchStyle.ACCENT)
		return
	if token != _pending_request or _pending_revision != _revision:
		return
	_running = false
	_run_button.disabled = false
	_run_button.text = "▶ 运行仿真"
	if not error.is_empty():
		UiSfx.play("warn")
		_notice(error, WorkbenchStyle.ALERT)
		return
	if operation == "DiagnoseBlueprintMessage":
		_diagnosis = data
		_show_diagnosis = true
		_report_diagnosis()
	elif operation == "AnalyseSelectionMessage":
		_selection_page.display(data, _items)
		UiMotion.pop_open(_selection_overlay, _selection_page)
		_notice("框选自动分析完成", WorkbenchStyle.PIPE)
	elif operation == "SimulateWorkspaceMessage":
		if data.get("verdict") == "Rejected":
			_workspace_sim = {}
			_result = {}
			_board.statuses = {}
			_playing = false
			_pending_auto_speed = 0.0
			_sim_banner.hide()
			_sync_bottom_dock()
			_workspace_overlay.hide()
			var problems: Array[Dictionary] = LayoutData.records(data.get("issues", data.get("globalIssues", [])))
			for rep: Dictionary in LayoutData.records(data.get("bases", [])):
				for issue: Dictionary in LayoutData.records(_dict(rep.get("diagnosis")).get("issues", [])):
					if issue.get("severity") == "Reject":
						var reported: Dictionary = issue.duplicate()
						reported["baseId"] = rep.get("baseId", "")
						reported["message"] = str(rep.get("baseName")) + " · " + str(issue.get("message"))
						problems.append(reported)
			if not problems.is_empty():
				_compliance_dialog.display(problems)
				UiMotion.pop_open(_compliance_overlay, _compliance_dialog)
			_notice("工作区未通过检查，未执行仿真。", WorkbenchStyle.ALERT)
			return
		_isolated = false
		_workspace_sim = data
		UiSfx.play("complete")
		_board.trigger_scan_sweep()
		var reports: Array[Dictionary] = LayoutData.records(data.get("bases", []))
		for rep: Dictionary in reports:
			if str(rep.get("baseId", "")) == _active_base_id:
				_diagnosis = _dict(rep.get("diagnosis"))
				var rep_trace: Dictionary = _dict(rep.get("trace"))
				if not rep_trace.is_empty():
					_result = {"diagnosis": _diagnosis, "trace": rep_trace, "theoretical": rep.get("theoretical", [])}
					_timeline.max_value = (rep_trace.get("clockMs", 0) as float) / 1000.0
					if _pending_auto_speed > 0.0:
						_set_speed(_pending_auto_speed)
						_pending_auto_speed = 0.0
						_clock_cursor = 0.0
						_timeline.set_value_no_signal(0.0)
						_seek(0.0)
						_playing = true
						_play_button.text = "暂停"
					else:
						_timeline.set_value_no_signal(_timeline.max_value)
						_seek(_timeline.max_value)
					_work_phase = 1
					_sync_work_phase_tabs(1)
					_sync_bottom_dock()
					_fault_button.visible = not _fault_event().is_empty()
				else:
					var issues: Array[Dictionary] = LayoutData.records(_diagnosis.get("issues", []))
					if not issues.is_empty():
						_compliance_dialog.display(issues)
						UiMotion.pop_open(_compliance_overlay, _compliance_dialog)
				break
		_refresh_inspector()
		_workspace_page.display(_workspace, _workspace_sim, _items)
		var bn_cnt: int = data.get("bottleneckCount", LayoutData.records(data.get("bottlenecks", [])).size()) as int
		var has_fault: bool = not _fault_event().is_empty()
		var summary_str: String = "%s · %d 座基地 · 电网 %d/%d kW · %s" % [
			LayoutData.duration((data.get("seconds", 0) as int)), reports.size(), data.get("totalPowerLoadKw", 0) as int, data.get("totalPowerGenKw", 0) as int,
			("瓶颈 %d 次" % bn_cnt) if bn_cnt > 0 else "运行顺畅"
		]
		_show_sim_result_banner(summary_str, has_fault, true)
		_notice("回放已就绪", WorkbenchStyle.OK)
	elif operation == "SimulateBlueprintStreamMessage" or operation == "SimulateBlueprintMessage" or operation == "SimulateSelectionMessage":
		_isolated = operation == "SimulateSelectionMessage"
		_stream = {}
		_result = data
		_trace_cache = {}
		_trace_cache_for = null
		_diagnosis = _dict(data.get("diagnosis"))
		if _diagnosis.is_empty() and data.has("timeline"):
			_diagnosis = {"verdict": data.get("verdict", ""), "issues": data.get("issues", []) as Array}
		var trace: Dictionary = _trace()
		if trace.is_empty():
			_playing = false
			_board.statuses = {}
			_sync_bottom_dock()
			_show_diagnosis = true
			var diag_issues: Array[Dictionary] = LayoutData.records(_diagnosis.get("issues", []))
			if not diag_issues.is_empty():
				_compliance_dialog.display(diag_issues)
				UiMotion.pop_open(_compliance_overlay, _compliance_dialog)
			_report_diagnosis()
			return
		UiSfx.play("complete")
		_board.trigger_scan_sweep()
		_timeline.max_value = (trace.get("clockMs", 0) as float) / 1000.0
		if _pending_auto_speed > 0.0:
			_set_speed(_pending_auto_speed)
			_pending_auto_speed = 0.0
			_clock_cursor = 0.0
			_timeline.set_value_no_signal(0.0)
			_seek(0.0)
			_playing = true
			_play_button.text = "暂停"
		else:
			_timeline.set_value_no_signal(_timeline.max_value)
			_seek(_timeline.max_value)
		_work_phase = 1
		_sync_work_phase_tabs(1)
		_sync_bottom_dock()
		var fault_ev: Dictionary = _fault_event()
		var has_fault: bool = not fault_ev.is_empty()
		_fault_button.visible = has_fault
		_refresh_inspector()
		var sec_tot: int = int(roundf(_timeline.max_value))
		if operation == "SimulateSelectionMessage":
			_show_sim_result_banner("框选隔离 · %s · 虚拟边界" % LayoutData.duration(sec_tot), has_fault, false)
			_notice("框选隔离调试完成（已自动挂载虚拟边界）", WorkbenchStyle.ACCENT)
		else:
			_show_sim_result_banner("推演完成 · %s · %s" % [LayoutData.duration(sec_tot), "发现堵塞根因！" if has_fault else "产线运行顺畅"], has_fault, false)
		if _brief_overlay.visible:
			_brief.display(_result, _items, _timeline.value)

func _report_diagnosis() -> void:
	var verdict: String = _diagnosis.get("verdict", "") as String
	match verdict:
		"Accepted": _notice("通过")
		"Pending": _notice("有待核项", WorkbenchStyle.BELT)
		_: _notice("有布局冲突", WorkbenchStyle.ALERT)
	_refresh_inspector()

static func _dict(value: Variant) -> Dictionary:
	return value as Dictionary if value is Dictionary else {}

var _trace_cache: Dictionary = {}
var _trace_cache_for: Variant = null
var _stream: Dictionary = {}
var _preflight: bool = false

func _trace() -> Dictionary:
	if _result.is_empty():
		return {}
	if _trace_cache_for == _result:
		return _trace_cache
	if _result.has("timeline"):
		_trace_cache = _dense_trace(_result)
	else:
		_trace_cache = _dict(_result.get("trace"))
	_trace_cache_for = _result
	return _trace_cache

# CanvasSimulationResult -> 回放结构：statuses/lineItems/blockedLines 由 dense 原生
# 字段（powerStatus、通道状态、路由占用）投影，语义与游戏一致。
func _dense_trace(data: Dictionary) -> Dictionary:
	var samples: Array = []
	var last: Dictionary = {}
	var last_status: Dictionary = {}
	var last_inputs: Dictionary = {}
	var last_outputs: Dictionary = {}
	for raw: Variant in data.get("timeline", []) as Array:
		var sample: Dictionary = _dict(raw)
		if sample.is_empty():
			continue
		var statuses: Dictionary = {}
		var progress_ms: Dictionary = {}
		var inputs: Dictionary = {}
		var outputs: Dictionary = {}
		var devices: Dictionary = _dict(sample.get("devices"))
		for id: Variant in devices:
			var device: Dictionary = _dict(devices.get(id))
			statuses[str(id)] = _dense_status(device)
			var per_recipe: Dictionary = {}
			for channel: Variant in _dict(device.get("channels")):
				var info: Dictionary = _dict(_dict(device.get("channels")).get(channel))
				var recipe_id: String = str(info.get("recipeId", ""))
				if recipe_id.is_empty():
					continue
				per_recipe[recipe_id] = (info.get("progressSeconds", 0) as float) * 1000.0
			if not per_recipe.is_empty():
				progress_ms[str(id)] = per_recipe
			var device_inputs: Dictionary = _dict(device.get("inputs"))
			var device_outputs: Dictionary = _dict(device.get("outputs"))
			if not device_inputs.is_empty():
				inputs[str(id)] = device_inputs
			if not device_outputs.is_empty():
				outputs[str(id)] = device_outputs
		var line_items: Dictionary = {}
		var blocked: Array = []
		for route_id: Variant in _dict(sample.get("routes")):
			var route: Dictionary = _dict(_dict(sample.get("routes")).get(route_id))
			var items: Array = route.get("items", []) as Array
			if not items.is_empty():
				line_items[str(route_id)] = items
			var occupied: Array = route.get("occupied", []) as Array
			var jammed: bool = not occupied.is_empty() and occupied.size() == items.size()
			if jammed:
				for count: Variant in occupied:
					if (count as int) <= 0:
						jammed = false
						break
			if jammed:
				blocked.append(str(route_id))
		last_status = statuses
		last_inputs = inputs
		last_outputs = outputs
		last = sample
		samples.append({"atMs": sample.get("atMs", 0), "statuses": statuses, "lineItems": line_items,
			"blockedLines": blocked, "progressMs": progress_ms, "deviceInputs": inputs,
			"deviceOutputs": outputs, "stock": _dict(_dict(sample.get("warehouse")).get("stock")),
			"warehouse": _dict(sample.get("warehouse"))})
	var end_state: Array = []
	for id: Variant in last_status:
		end_state.append({"id": id, "status": last_status.get(id, ""), "inputs": last_inputs.get(id, {}),
			"outputs": last_outputs.get(id, {})})
	return {"clockMs": data.get("clockMs", 0), "samples": samples,
		"devices": end_state, "lines": [], "events": data.get("events", []) as Array,
		"order": "Dense", "warehouses": {"regional": {"stock": _dict(_dict(last.get("warehouse")).get("stock"))}}}

func _dense_status(device: Dictionary) -> String:
	if str(device.get("powerStatus", "")) == "out-of-power-range":
		return "PausedPower"
	var running := false
	for channel: Variant in _dict(device.get("channels")):
		var info: Dictionary = _dict(_dict(device.get("channels")).get(channel))
		if str(info.get("state", "")) == "waiting-output":
			return "OutputBlocked"
		if (info.get("progressSeconds", 0) as float) > 0.0:
			running = true
	return "Running" if running else "Idle"

# 流式仿真：后台逐拍计算，前台用已到达的样本先开回放。
func _on_stream_progress(operation: String, revision: int, lines: PackedStringArray) -> void:
	if operation != "SimulateBlueprintStreamMessage" or _stream.is_empty():
		return
	var grew := false
	for line: String in lines:
		var obj: Variant = JSON.parse_string(line)
		if obj is Dictionary:
			var record: Dictionary = obj as Dictionary
			var kind: String = str(record.get("type", ""))
			var prepared: bool = _stream.get("prepared", false) as bool
			if kind == "prepared" and not prepared:
				_stream["prepared"] = true
				_stream_prepared(record)
			elif kind == "sample":
				var samples: Array = _stream.get("samples", []) as Array
				samples.append(record.get("sample", {}))
				grew = true
			elif kind == "frame":
				var frames: Array = _stream.get("frames", []) as Array
				frames.append([record.get("tick", 0), record.get("frame", {})])
	if grew and (_stream.get("prepared", false) as bool):
		_stream_flush()

func _stream_prepared(prepared: Dictionary) -> void:
	_diagnosis = {"verdict": prepared.get("verdict", ""), "issues": prepared.get("issues", []) as Array}
	_result = {
		"revision": _request_token(), "verdict": prepared.get("verdict", ""),
		"issues": prepared.get("issues", []) as Array, "baseId": prepared.get("baseId", ""),
		"seconds": _options.get("seconds", DEFAULT_SECONDS), "engine": "dense",
		"timeline": [], "events": [], "clockMs": prepared.get("clockMs", 0),
		"sampleIntervalMs": 250, "detailStride": 0, "detailFrames": [],
		"transfers": 0, "supplyRates": {}, "routeCount": 0, "assumptions": []
	}
	_trace_cache = {}
	_trace_cache_for = null
	_timeline.max_value = (prepared.get("clockMs", 0) as float) / 1000.0
	if _pending_auto_speed > 0.0:
		_set_speed(_pending_auto_speed)
		_pending_auto_speed = 0.0
	else:
		_set_speed(25.0)
	_clock_cursor = 0.0
	_timeline.set_value_no_signal(0.0)
	_seek(0.0)
	_playing = true
	_play_button.text = "暂停"
	_work_phase = 1
	_sync_work_phase_tabs(1)
	_sync_bottom_dock()
	var issues: Array[Dictionary] = LayoutData.records(_diagnosis.get("issues", []))
	if not issues.is_empty():
		_notice("仿真运行中 · %d 项待核提示" % issues.size(), WorkbenchStyle.BELT)
	else:
		_notice("仿真运行中，回放已开始", WorkbenchStyle.ACCENT)

func _stream_flush() -> void:
	if _result.is_empty():
		return
	_result["timeline"] = (_stream.get("samples", []) as Array).duplicate()
	_result["detailFrames"] = (_stream.get("frames", []) as Array).map(func(pair: Array) -> Dictionary:
		return pair[1] as Dictionary)
	_trace_cache = {}
	_trace_cache_for = null
	if _detail_overlay.visible and not _selection.is_empty():
		_detail_page.show_sample(_device_at_cursor(_selection[0]))
	_seek(_timeline.value)

# 光标时刻的完整 dense 帧：详情页从这里读 slotItems/channelRecipes/powerStatus。
func _dense_frame(cursor_ms: int) -> Dictionary:
	var frames: Array = _result.get("detailFrames", []) as Array
	var best: Dictionary = {}
	for raw: Variant in frames:
		var frame: Dictionary = _dict(raw)
		var tick: int = frame.get("tickNumber", 0) as int
		if tick * 250 <= cursor_ms:
			best = frame
	if best.is_empty() and not frames.is_empty():
		best = _dict(frames[0])
	return best

func _sample(trace: Dictionary, at_ms: int) -> Dictionary:
	var samples: Array = trace.get("samples",[]) as Array
	var low := 0
	var high := samples.size()
	while low < high:
		var mid := (low+high)/2
		if ((samples[mid] as Dictionary).get("atMs",0) as int) <= at_ms:
			low = mid+1
		else:
			high = mid
	return samples[low-1] as Dictionary if low>0 else {}

func _device_at_cursor(id: String) -> Dictionary:
	var trace := _trace()
	if trace.is_empty():
		return {}
	var at_ms := roundi(_timeline.value * 1000)
	var base: Dictionary
	if _timeline.value >= _timeline.max_value:
		base = LayoutData.index(trace.get("devices",[])).get(id,{}) as Dictionary
	else:
		var sample := _sample(trace, at_ms)
		base = {"status":_board.statuses.get(id,""),"atMs":sample.get("atMs",0),
			"progressMs":(sample.get("progressMs",{}) as Dictionary).get(id,{}),
			"inputs":(sample.get("deviceInputs",{}) as Dictionary).get(id,{}),
			"outputs":(sample.get("deviceOutputs",{}) as Dictionary).get(id,{}),
			"capacity":(LayoutData.index(trace.get("devices",[])).get(id,{}) as Dictionary).get("capacity")}
	var frame := _dense_frame(at_ms)
	var dense: Dictionary = _dict(_dict(frame.get("devices")).get(id))
	if not dense.is_empty():
		base["dense"] = dense
		base["atMs"] = (frame.get("tickNumber", 0) as int) * 250
		base["powerStatus"] = dense.get("powerStatus", "")
	return base

func _seek(seconds: float) -> void:
	var trace: Dictionary = _trace()
	var total: float = (trace.get("clockMs", 0) as float) / 1000.0
	_clock.text = LayoutData.timestamp(seconds) + " / " + LayoutData.duration(int(total))
	if not _playing or absf(seconds - _clock_cursor) > 0.5:
		_clock_cursor = seconds
	var sample := _sample(trace,roundi(seconds*1000))
	var flags := (sample.get("statuses",{}) as Dictionary).duplicate()
	_board.line_items = (sample.get("lineItems",{}) as Dictionary).duplicate()
	_board.blocked_lines.clear()
	for key: Variant in sample.get("blockedLines",[]) as Array:
		_board.blocked_lines[key] = true
	if not sample.has("statuses"):
		for event: Dictionary in LayoutData.records(trace.get("events", [])):
			if (event.get("atMs", 0) as float) <= seconds * 1000.0:
				flags[event.get("device")] = event.get("status", "")
	if seconds >= total:
		for device: Dictionary in LayoutData.records(trace.get("devices", [])):
			flags[device.get("id")] = device.get("status")
		for line: Dictionary in LayoutData.records(trace.get("lines",[])):
			if line.has("items"):
				_board.line_items[line.id] = line.items
			if line.get("blocked",false):
				_board.blocked_lines[line.id] = true
	_board.statuses = flags
	if _detail_overlay.visible and not _selection.is_empty():
		_detail_page.show_sample(_device_at_cursor(_selection[0]))
	if _inspector_frame.visible and not _selection.is_empty():
		if not _route(_selection[0]).is_empty() or _inspector._tab == 2:
			_refresh_inspector()
		else:
			_inspector.update_state(_device_at_cursor(_selection[0]))
	_board.queue_redraw()
	if _brief_overlay.visible:
		_brief.set_clock(seconds)

func _toggle_play() -> void:
	if _trace().is_empty():
		return
	_playing = not _playing
	if _playing:
		_clock_cursor = 0.0 if _timeline.value >= _timeline.max_value else _timeline.value
		_timeline.value = _clock_cursor
	_play_button.text = "暂停" if _playing else "播放"

func _toggle_brief() -> void:
	_blueprint_overlay.hide()
	if _brief_overlay.visible:
		_brief_overlay.hide()
		_sync_work_phase_tabs(1 if _work_phase == 1 else 0)
	else:
		_brief.display(_result, _items, _timeline.value)
		UiMotion.pop_open(_brief_overlay, _brief)

func _fault_event() -> Dictionary:
	for event: Dictionary in LayoutData.records(_trace().get("events", [])):
		if event.get("status") == "OutputBlocked":
			return event
	return {}

func _first_fault() -> void:
	var fault: Dictionary = _fault_event()
	if not fault.is_empty():
		var cause: Variant = fault.get("cause")
		var target: String = cause as String if cause is String else fault.get("device", "") as String
		_jump_time(target, (fault.get("atMs", 0) as float) / 1000.0)

func _jump_time(target: String, seconds: float) -> void:
	_brief_overlay.hide()
	_timeline.value = seconds
	_jump_element(target)

func _jump_element(target: String) -> void:
	_selection.assign([target])
	var device: Dictionary = _device(target)
	if not device.is_empty():
		_board.center_on(LayoutData.point(device.get("at")), true)
	else:
		var route: Dictionary = _route(target)
		var cells: Array[Dictionary] = LayoutData.records(route.get("cells", []))
		if not cells.is_empty():
			_board.center_on(LayoutData.point(cells[cells.size() / 2]), true)
	_board.pulse_target(target)
	_sync_board()

func _verify(suite_live: bool) -> void:
	await get_tree().process_frame
	await get_tree().process_frame
	var controls: bool = _verify_controls()
	if not controls or not suite_live:
		get_tree().quit(0 if controls else 1)
		return

	_open_layout(_examples[0])
	var deadline: int = Time.get_ticks_msec() + 23000
	while not _loaded_catalog and Time.get_ticks_msec() < deadline:
		await get_tree().process_frame
	if not _loaded_catalog:
		print("SCALA: unavailable")
		get_tree().quit(1)
		return
	_simulate()
	deadline = Time.get_ticks_msec() + 23000
	while _result.is_empty() and Time.get_ticks_msec() < deadline:
		await get_tree().process_frame
	var trace: bool = not _trace().is_empty()
	_toggle_brief()
	var brief_open: bool = _brief_overlay.visible
	_toggle_brief()
	var saved: bool = true
	var location: String = OS.get_environment("AIC_WORKBENCH_HOME")
	if not location.is_empty():
		var path: String = location.path_join("verify-roundtrip-%s.json" % OS.get_process_id())
		_file_action = FileAction.EXPORT
		_file_selected(path)
		_open_layout(LayoutData.fresh(_layout))
		_file_action = FileAction.IMPORT
		_file_selected(path)
		saved = _layout.get("name") == _examples[0].get("name") and _layout.get("routes") == _examples[0].get("routes")
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)
	print("SCALA: trace=%s brief=%s layout_roundtrip=%s" % [trace, brief_open, saved])
	get_tree().quit(0 if trace and brief_open and saved else 1)

func _verify_controls() -> bool:
	_slots.assign(VERIFY_SLOT_SEEDS.duplicate())
	_refresh_slots()
	_open_layout(LayoutData.fresh(_layout))
	_test_key(KEY_1)
	_test_click(Vector2(5.5, 6.5))
	var first: Array[Dictionary] = LayoutData.records(_layout.get("devices"))
	var placed: bool = first.size() == 1 and _mode == Mode.SELECT
	_test_key(KEY_1)
	_test_click(Vector2(5.5, 6.5))
	var overlap: bool = _mode == Mode.PLACE and LayoutData.records(_layout.get("devices")).size() == 1
	_test_key(KEY_ESCAPE)
	_test_key(KEY_E)
	var device: Dictionary = first[0] if placed else {}
	var port: Dictionary = _world_output({"device": device.get("id"), "port": "o0"})
	var wired: bool = false
	var extended: bool = false
	if not port.is_empty():
		_test_click(BoardGeometry.point_for(port))
		_test_click(Vector2(5.5, 3.5))
		var wires: Array[Dictionary] = LayoutData.records(_layout.get("routes"))
		wired = wires.size() == 1 and wires[0].get("to") == null
		if wired:
			_test_click(Vector2(5.5, 3.5))
			_test_click(Vector2(5.5, 1.5))
			var revised: Array[Dictionary] = LayoutData.records(_layout.get("routes"))
			extended = revised.size() == 1 and LayoutData.records(revised[0].get("cells")).size() > LayoutData.records(wires[0].get("cells")).size()
	_test_key(KEY_X)
	_test_drag(Vector2(3.5, 1.5), Vector2(9.5, 9.5))
	var frame: bool = _selection.size() == 2
	_test_key(KEY_M)
	_test_key(KEY_ESCAPE)
	var canceled: bool = _mode == Mode.BATCH and _selection.size() == 2 and _layout.get("devices") == first
	_test_key(KEY_C, true)
	_test_key(KEY_R)
	_test_click(Vector2(17.5, 8.5))
	var copied: bool = LayoutData.records(_layout.get("devices")).size() == 2 and LayoutData.records(_layout.get("routes")).size() == 2
	_test_key(KEY_F)
	var removed: bool = LayoutData.records(_layout.get("devices")).size() == 1
	_test_key(KEY_Z, true)
	var undone: bool = LayoutData.records(_layout.get("devices")).size() == 2
	_test_key(KEY_F1)
	var blueprints_open: bool = _blueprint_overlay.visible
	_test_key(KEY_ESCAPE)
	_test_key(KEY_F2)
	var layer_changed: bool = _layer == 1
	_test_key(KEY_X)
	if _mode == Mode.BATCH:
		_test_key(KEY_X)
	_test_key(KEY_ESCAPE)
	_test_drag(Vector2(6.5, 7.5), Vector2(7.5, 13.5))
	var moved: bool = LayoutData.point(_device(device.get("id", "") as String).get("at")) == Vector2i(6, 12)
	var source_id: String = device.get("id", "") as String
	_test_key(KEY_Q)
	var fluid: Dictionary = _world_output({"device": source_id, "port": "o3"})
	var pipe_dragged: bool = false
	if not fluid.is_empty():
		var begin: Vector2 = BoardGeometry.point_for(fluid)
		_test_drag(begin, begin + Vector2(7.5, 0))
		for wire: Dictionary in LayoutData.records(_layout.get("routes")):
			var from: Dictionary = wire.get("from", {}) as Dictionary
			if wire.get("medium") == "Pipe" and from.get("device") == source_id:
				pipe_dragged = true
				break
	print("CONTROLS: place=%s overlap=%s wire=%s extend=%s frame=%s cancel=%s copy=%s stow=%s undo=%s library=%s layer=%s drag=%s pipe_drag=%s" %
		[placed, overlap, wired, extended, frame, canceled, copied, removed, undone, blueprints_open, layer_changed, moved, pipe_dragged])
	return placed and overlap and wired and extended and frame and canceled and copied and removed and undone and blueprints_open and layer_changed and moved and pipe_dragged

func _test_key(code: Key, ctrl: bool = false) -> void:
	var key: InputEventKey = InputEventKey.new()
	key.keycode = code
	key.physical_keycode = code
	key.ctrl_pressed = ctrl
	key.pressed = true
	get_viewport().push_input(key, true)

func _test_click(grid: Vector2) -> void:
	_test_mouse(MOUSE_BUTTON_LEFT, true, _board.pixel(grid))
	_test_mouse(MOUSE_BUTTON_LEFT, false, _board.pixel(grid))

func _test_drag(first: Vector2, last: Vector2) -> void:
	var start: Vector2 = _board.pixel(first)
	var finish: Vector2 = _board.pixel(last)
	_test_mouse(MOUSE_BUTTON_LEFT, true, start)
	var motion: InputEventMouseMotion = InputEventMouseMotion.new()
	motion.position = finish
	motion.global_position = finish
	motion.relative = finish - start
	motion.button_mask = MOUSE_BUTTON_MASK_LEFT
	get_viewport().push_input(motion, true)
	_test_mouse(MOUSE_BUTTON_LEFT, false, finish)

func _test_mouse(button: MouseButton, pressed: bool, pixels: Vector2) -> void:
	var event: InputEventMouseButton = InputEventMouseButton.new()
	event.button_index = button
	event.pressed = pressed
	event.position = pixels
	event.global_position = pixels
	if pressed:
		event.button_mask = MOUSE_BUTTON_MASK_LEFT
	get_viewport().push_input(event, true)

func _close_all_overlays() -> void:
	_industrial_overlay.hide()
	_blueprint_overlay.hide()
	_brief_overlay.hide()
	_settings_overlay.hide()
	_tech_overlay.hide()
	_studio_overlay.hide()
	_guide_overlay.hide()
	_compliance_overlay.hide()
	_selection_overlay.hide()
	_base_config_overlay.hide()
	_workspace_overlay.hide()
	if is_instance_valid(_detail_overlay):
		_detail_overlay.hide()
	_catalog_panel.hide()
	_catalog_panel.set_target_slot(-1)
	_sync_bottom_dock()
	if is_instance_valid(_splash):
		_splash.hide()

func _inspect_vent(id: String) -> void:
	var vent := LayoutData.index(_layout.get("resourceNodes",[])).get(id,{}) as Dictionary
	if vent.is_empty():
		return
	_detail_overlay.hide()
	_selection.clear()
	_sync_board()
	_zoom_pill.hide()
	_inspector.display_vent(vent,func(gas: String,rate: int) -> void:
		var changed := LayoutData.gas_node(id,LayoutData.point(vent.at),gas,rate)
		_change(LayoutData.replace(_layout,"resourceNodes",changed),[])
		_inspect_vent(id)
	)
	UiMotion.reveal_drawer(_inspector_frame,true)

func _open_device_detail(device_id: String) -> void:
	var dev: Dictionary = _device(device_id)
	if dev.is_empty():
		return
	var def_id: String = str(dev.get("definition", ""))
	var definition: Dictionary = _definitions.get(def_id, {}) as Dictionary
	var recipes: Array[Dictionary] = LayoutData.records(_recipes.get(def_id, []))
	var snap: Dictionary = _device_at_cursor(device_id)
	_selection.assign([device_id])
	_detail_page.display(dev, definition, recipes, snap, _items, _layout, _definitions)
	UiMotion.enter_detail(_detail_overlay, _detail_page)

func _toggle_fullscreen() -> void:
	var cur: int = DisplayServer.window_get_mode()
	if cur == DisplayServer.WINDOW_MODE_FULLSCREEN or cur == DisplayServer.WINDOW_MODE_EXCLUSIVE_FULLSCREEN:
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)
		_notice("已切换为窗口模式（F11 切回全屏）")
	else:
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
		_notice("已进入全屏模式（F11 退出全屏）", WorkbenchStyle.ACCENT)

func _on_board_hover(cell: Vector2i, element_id: String, zoom_pct: int) -> void:
	if is_instance_valid(_zoom_label):
		_zoom_label.text = "%d%%" % zoom_pct
	if not is_instance_valid(_hud_status):
		return
	var w: int = _layout.get("width", 40) as int
	var h: int = _layout.get("height", 40) as int
	var extra: String = ""
	if not element_id.is_empty():
		var d: Dictionary = _device(element_id)
		if not d.is_empty():
			var df: Dictionary = _definitions.get(d.get("definition"), {}) as Dictionary
			extra = "  ·  " + str(df.get("name", element_id))
	var coords: String = "(%d, %d)  ·  " % [cell.x, cell.y] if cell != Vector2i(-1, -1) else ""
	_hud_status.text = "%s%d×%d%s" % [coords, w, h, extra]

func _auto_bus_rotation(def_id: String, cell: Vector2i) -> int:
	if _layout.get("region") == "wuling":
		var segments: Array[Rect2i] = []
		for dev: Dictionary in LayoutData.records(_layout.get("devices", [])):
			if dev.get("definition") == "log_hongs_bus" and dev.get("enabled", true) and not dev.get("powerOff", false):
				segments.append(BoardGeometry.device_rect(dev, _definitions["log_hongs_bus"] as Dictionary))
		for side: int in range(4):
			var back: Vector2i = cell - BoardGeometry.STEPS[side]
			var along: Vector2i = Vector2i.RIGHT if side % 2 == 0 else Vector2i.DOWN
			var valid: bool = false
			for offset: int in range(3):
				var point: Vector2i = back + offset * along
				if segments.any(func(rect: Rect2i) -> bool: return rect.has_point(point)):
					valid = true
					break
			if valid:
				return side if def_id == "unloader_1" else (side + 2) % 4
		return -1
	var w: int = _layout.get("width", 40) as int
	var h: int = _layout.get("height", 40) as int
	if def_id == "unloader_1":
		if cell.y <= 1: return 2
		if cell.y >= h - 2: return 0
		if cell.x <= 1: return 1
		if cell.x >= w - 2: return 3
	elif def_id == "loader_1":
		if cell.y <= 1: return 0
		if cell.y >= h - 2: return 2
		if cell.x <= 1: return 3
		if cell.x >= w - 2: return 1
	return -1

func _sync_active_base_into_workspace() -> void:
	if _workspace.is_empty() or _active_base_id.is_empty():
		return
	var bases: Array = _workspace.get("bases", []) as Array
	for i: int in range(bases.size()):
		var b: Dictionary = bases[i] as Dictionary
		if str(b.get("id", "")) == _active_base_id:
			b["layout"] = _layout.duplicate(true)
			bases[i] = b
			break
	_workspace["bases"] = bases

func _toggle_region() -> void:
	if _running:
		_notice("请等待当前仿真结束。")
		return
	_sync_active_base_into_workspace()
	var current: String = str(_workspace.get("region", ""))
	if not current.is_empty():
		_regions[current] = {"workspace": _workspace, "active": _active_base_id, "sim": _workspace_sim}
	var target: String = "valley4" if current == "wuling" else "wuling"
	if current.is_empty():
		target = _resume_region
	_active_base_id = ""
	if _regions.has(target):
		var saved: Dictionary = _regions[target] as Dictionary
		_workspace = saved["workspace"] as Dictionary
		_workspace_sim = saved["sim"] as Dictionary
		_switch_base(str(saved["active"]))
	else:
		_workspace = {"schema": 2, "ruleVersion": _catalog.get("version"), "id": "valley4-industrial",
			"name": "四号谷地工业群", "region": "valley4", "bases": [],
			"sharedWarehouse": {"capacityByItem": 100000, "stock": {"item_iron_ore": 5000}}}
		for tpl: Dictionary in _workspace_templates:
			if tpl.get("region") == "valley4":
				_add_base_from_template(tpl, str(tpl.get("id")) == "valley4_protocol_core")
		var valley_bases := LayoutData.records(_workspace.get("bases", []))
		if not valley_bases.is_empty():
			_switch_base(str(valley_bases[0].id))

func _refresh_base_tabs() -> void:
	if not is_instance_valid(_base_tabs_row):
		return
	WorkbenchStyle.clear(_base_tabs_row)
	_region_switch.visible = not _workspace_templates.is_empty()
	_region_switch.text = "武陵 ⇄" if _workspace.get("region") == "wuling" else "谷地 ⇄"
	var bases: Array[Dictionary] = LayoutData.records(_workspace.get("bases", []))
	if bases.size() > 3:
		var picker: OptionButton = OptionButton.new()
		picker.add_theme_font_size_override("font_size", 30)
		picker.get_popup().add_theme_font_size_override("font_size", 30)
		for b: Dictionary in bases:
			picker.add_item(str(b.get("name", "")))
			if b.get("id") == _active_base_id:
				picker.select(picker.item_count - 1)
		picker.item_selected.connect(func(idx: int) -> void: _switch_base(str(bases[idx]["id"])))
		_base_tabs_row.add_child(picker)
		return
	for b: Dictionary in bases:
		var bid: String = str(b.get("id", ""))
		var bname: String = str(b.get("name", bid)).split("·")[0].strip_edges().replace("援建点", "").replace("建设点", "").replace("协议核心区", "")
		var lay: Dictionary = b.get("layout", {}) as Dictionary
		var active: bool = bid == _active_base_id
		var caption: String = "%s %d×%d" % [bname.left(4), lay.get("width", 0) as int, lay.get("height", 0) as int] if active else bname.left(4)
		var btn: Button = WorkbenchStyle.button(caption, _switch_base.bind(bid))
		WorkbenchStyle.apply_tab_style(btn, active)
		_base_tabs_row.add_child(btn)

func _switch_base(base_id: String) -> void:
	_sync_active_base_into_workspace()
	for b: Dictionary in LayoutData.records(_workspace.get("bases", [])):
		if str(b.get("id", "")) == base_id:
			_board.reset_gesture()
			_begin_tool(Mode.SELECT)
			_active_base_id = base_id
			_history = EditorHistory.new()
			var saved_sim: Dictionary = _workspace_sim
			_set_layout((b.get("layout", {}) as Dictionary).duplicate(true), [])
			_workspace_sim = saved_sim
			_options["changes"] = []
			_options["seconds"] = _ui_settings.get("seconds", DEFAULT_SECONDS)
			for rep: Dictionary in LayoutData.records(_workspace_sim.get("bases", [])):
				if rep.get("baseId") == base_id and rep.get("trace") is Dictionary:
					_diagnosis = _dict(rep.get("diagnosis"))
					_result = {"diagnosis": _diagnosis, "trace": rep["trace"], "theoretical": rep.get("theoretical", [])}
					_timeline.max_value = (_trace().get("clockMs", 0) as float) / 1000.0
					_timeline.set_value_no_signal(_timeline.max_value)
					_seek(_timeline.max_value)
					_fault_button.visible = not _fault_event().is_empty()
					break
			UiSfx.play("tap")
			_refresh_base_tabs()
			_sync_bottom_dock()
			_refresh_inspector()
			_board.fit()
			_notice("已切换至：%s" % str(b.get("name", base_id)), WorkbenchStyle.ACCENT)
			return

func _open_base_config() -> void:
	_close_all_overlays()
	var bases: Array[Dictionary] = LayoutData.records(_workspace.get("bases", []))
	var cur_name: String = str(_layout.get("name", "武陵基地"))
	for b: Dictionary in bases:
		if str(b.get("id", "")) == _active_base_id:
			cur_name = str(b.get("name", cur_name))
	_base_config_page.open_for(cur_name, _layout, _workspace_templates, bases.size() > 1)
	UiMotion.pop_open(_base_config_overlay, _base_config_page)

func _apply_base_config(base_name: String, width: int, height: int, outer_ring: int, bus_edges: Dictionary) -> void:
	var draft: Dictionary = _layout.duplicate(true)
	if not base_name.is_empty():
		draft["name"] = base_name
	draft["width"] = width
	draft["height"] = height
	if draft.get("region") == "wuling":
		outer_ring = maxi(10, (draft.get("outerRing", 10) as int))
		bus_edges = {}
	draft["outerRing"] = outer_ring
	var segs: Array[Dictionary] = []
	var has_nw: bool = (bus_edges.get("north", false) as bool) or (bus_edges.get("west", false) as bool)
	if has_nw:
		segs.append({"id": "bus-src-nw", "kind": "source", "edge": "north", "offset": -4})
	if bus_edges.get("north", false) as bool:
		for i: int in range(width / 8):
			segs.append({"id": "bus-n-%d" % i, "kind": "segment", "edge": "north", "offset": i * 8})
	if bus_edges.get("west", false) as bool:
		for i: int in range(height / 8):
			segs.append({"id": "bus-w-%d" % i, "kind": "segment", "edge": "west", "offset": i * 8})
	if bus_edges.get("south", false) as bool:
		segs.append({"id": "bus-src-s", "kind": "source", "edge": "south", "offset": -4})
		for i: int in range(width / 8):
			segs.append({"id": "bus-s-%d" % i, "kind": "segment", "edge": "south", "offset": i * 8})
	if bus_edges.get("east", false) as bool:
		segs.append({"id": "bus-src-e", "kind": "source", "edge": "east", "offset": -4})
		for i: int in range(height / 8):
			segs.append({"id": "bus-e-%d" % i, "kind": "segment", "edge": "east", "offset": i * 8})
	draft["busSegments"] = segs
	if not _workspace.is_empty() and not _active_base_id.is_empty():
		var bases: Array = _workspace.get("bases", []) as Array
		for i: int in range(bases.size()):
			var b: Dictionary = bases[i] as Dictionary
			if str(b.get("id", "")) == _active_base_id:
				if not base_name.is_empty():
					b["name"] = base_name
				b["layout"] = draft.duplicate(true)
				bases[i] = b
				break
		_workspace["bases"] = bases
	UiSfx.play("place")
	_change(draft, _selection)
	_refresh_base_tabs()
	_board.fit()
	_notice("已更新基地尺寸为 %d×%d" % [width, height], WorkbenchStyle.OK)

func _add_base_from_template(tpl: Dictionary, with_example: bool = false) -> void:
	if _workspace.is_empty() or tpl.get("region") != _workspace.get("region"):
		return
	_sync_active_base_into_workspace()
	var w: int = tpl.get("width", 50) as int
	var h: int = tpl.get("height", 50) as int
	var core_def: String = str(tpl.get("coreDefinition", "sp_sub_hub_1"))
	var new_id: String = _next_id("base")
	var base_name: String = str(tpl.get("name", "新建分基地"))
	var new_layout: Dictionary = {
		"schema": 1,
		"ruleVersion": str(_catalog.get("version", "1.7.2@12286495-6")),
		"name": base_name,
		"width": w,
		"height": h,
		"region": tpl.get("region"),
		"outerRing": tpl.get("outerRing", 10) as int,
		"busSegments": tpl.get("defaultBusSegments", []),
		"warehouses": {"regional": _workspace.get("sharedWarehouse", {"capacityByItem": 100000, "stock": {}})},
		"devices": [
			{
				"id": "core-" + new_id,
				"definition": core_def,
				"at": {"x": maxi(2, (w - 9) / 2), "y": maxi(2, (h - 9) / 2)},
				"rotation": 0,
				"enabled": true,
				"recipeIds": [],
				"bufferCapacity": null,
				"inputStock": {},
				"outputStock": {},
				"powerOff": false,
				"activationRequired": false,
				"gate": null,
				"autoClear": true,
				"store": "regional",
				"portItems": {},
			}
		],
		"routes": [],
		"resourceNodes": [],
	}
	if core_def.is_empty():
		new_layout["devices"] = []
	if with_example and tpl.get("region") == "valley4":
		var demo: Dictionary = LayoutData.read("res://data/valley-refinery.json")
		(new_layout["devices"] as Array).append_array(demo.get("devices", []) as Array)
		new_layout["routes"] = demo.get("routes", [])
	var bases: Array = _workspace.get("bases", []) as Array
	bases.append({
		"id": new_id,
		"name": base_name,
		"templateId": str(tpl.get("id", "")),
		"region": str(tpl.get("region", "wuling")),
		"powerBonusKw": tpl.get("powerBonusKw", 200) as int,
		"layout": new_layout,
	})
	_workspace["bases"] = bases
	_workspace_sim = {}
	_switch_base(new_id)

func _delete_current_base() -> void:
	var bases: Array = _workspace.get("bases", []) as Array
	if bases.size() <= 1:
		return
	for i: int in range(bases.size()):
		if str((bases[i] as Dictionary).get("id", "")) == _active_base_id:
			bases.remove_at(i)
			break
	_workspace["bases"] = bases
	_workspace_sim = {}
	_switch_base(str((bases[0] as Dictionary).get("id", "")))

func _open_workspace_overview(tab: int) -> void:
	_close_all_overlays()
	_sync_active_base_into_workspace()
	_workspace_page.display(_workspace, _workspace_sim, _items, tab)
	UiMotion.pop_open(_workspace_overlay, _workspace_page)

func _jump_workspace_bottleneck(base_id: String, device_id: String, at_sec: float) -> void:
	_switch_base(base_id)
	_set_work_phase(1)
	_jump_time(device_id, at_sec)

func _apply_settings(cfg: Dictionary) -> void:
	_ui_settings = cfg.duplicate(true)
	var bottom: bool = _ui_settings.get("bottom_build_bar", true) as bool
	_catalog_panel.set_bottom_mode(bottom)
	if bottom:
		_catalog_panel.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
		_catalog_panel.offset_left = 18
		_catalog_panel.offset_right = -18
		_catalog_panel.offset_top = -566
		_catalog_panel.offset_bottom = -12
	else:
		_catalog_panel.set_anchors_and_offsets_preset(Control.PRESET_LEFT_WIDE)
		_catalog_panel.offset_left = 18
		_catalog_panel.offset_right = 1130
		_catalog_panel.offset_top = 96
		_catalog_panel.offset_bottom = -18
	_sync_bottom_dock()
	_board.blueprint_mode = _ui_settings.get("blueprint_mode", false) as bool
	_board.show_labels = _ui_settings.get("show_labels", true) as bool
	_board.show_icons = _ui_settings.get("show_icons", true) as bool
	_board.show_power_aura = _ui_settings.get("show_power_aura", true) as bool
	UiMotion.animations_enabled = _ui_settings.get("enable_animations", true) as bool
	_options["seconds"] = _ui_settings.get("seconds", DEFAULT_SECONDS) as int
	_options["order"] = str(_ui_settings.get("order", "VerifyBoth"))
	_board.queue_redraw()

func _set_speed(mult: float, silent: bool = false) -> void:
	_speed_multiplier = mult
	for raw: Variant in _speed_buttons:
		var spd: float = raw as float
		var btn: Button = _speed_buttons[raw] as Button
		WorkbenchStyle.apply_segment_style(btn, is_equal_approx(spd, mult))
	if silent:
		return
	if is_zero_approx(mult):
		_playing = false
		_play_button.text = "播放"
		_notice("已进入 0× 时停模式（可用 +0.5s 逐拍步进）", WorkbenchStyle.PIPE)
	else:
		_notice("时间倍率：%d×" % int(mult), WorkbenchStyle.ACCENT)

func _step_once() -> void:
	if _trace().is_empty():
		return
	_playing = false
	_play_button.text = "播放"
	_clock_cursor = minf(_timeline.value + 0.5, _timeline.max_value)
	_timeline.value = _clock_cursor
	_board.queue_redraw()

func _cycle_resource_tool() -> void:
	var cycling := _mode == Mode.RESOURCE or (_mode == Mode.PLACE and _tool == "gas_pump_1")
	_resource_kind_idx = (_resource_kind_idx + 1) % 4 if cycling else 0
	if _resource_kind_idx < 2:
		_place("gas_pump_1")
		_include_vent = true
		_update_tools()
		_notice("放在 AIC 外侧网格 · 再点切换气种 · 选中可改产速", WorkbenchStyle.PIPE)
	else:
		_catalog_panel.hide()
		_begin_tool(Mode.RESOURCE)

func _toggle_resource_at(cell: Vector2i) -> void:
	var draft: Dictionary = _layout.duplicate(true)
	var nodes: Array[Dictionary] = LayoutData.records(draft.get("resourceNodes", []))
	for i: int in range(nodes.size()):
		if LayoutData.point(nodes[i].get("at")) == cell:
			nodes.remove_at(i)
			draft["resourceNodes"] = nodes
			_change(draft, [])
			_notice("已移除 (%d, %d) 资源点" % [cell.x, cell.y])
			return
	var specs: Array[Array] = [
		["OreVein", "富矿脉", "item_iron_ore", 30],
		["WaterSource", "活水水源", "item_liquid_water", 60],
	]
	var spec: Array = specs[_resource_kind_idx - 2]
	nodes.append({
		"id": _next_id("res"),
		"kind": str(spec[0]),
		"label": str(spec[1]),
		"at": LayoutData.json_cell(cell),
		"itemId": str(spec[2]),
		"ratePerMin": spec[3] as int,
	})
	draft["resourceNodes"] = nodes
	_change(draft, [])
	_notice("已放置 %s (%d, %d)" % [str(spec[1]), cell.x, cell.y], WorkbenchStyle.PIPE)

func _open_tech_lab(tab_idx: int) -> void:
	_close_all_overlays()
	if _presets_catalog.is_empty():
		GetPresetsRequest.send(_transport)
	else:
		_tech_page.set_catalog(_presets_catalog)
	_tech_page.open_tab(tab_idx)
	UiMotion.pop_open(_tech_overlay, _tech_page)

func _toggle_settings() -> void:
	if _settings_overlay.visible:
		_settings_overlay.hide()
	else:
		_close_all_overlays()
		_settings_page.open_with(_ui_settings)
		UiMotion.pop_open(_settings_overlay, _settings_page)

func _toggle_guide() -> void:
	if _guide_overlay.visible:
		_guide_overlay.hide()
	else:
		_close_all_overlays()
		UiMotion.pop_open(_guide_overlay, _guide_page)

func _open_studio(layout: Dictionary) -> void:
	_close_all_overlays()
	_studio_page.open_studio(layout, _definitions, _items, LayoutData.index(_catalog.get("recipes", [])))
	UiMotion.pop_open(_studio_overlay, _studio_page)

func _open_studio_from_selection() -> void:
	var module: Dictionary = LayoutModules.capture(_layout, _definitions, _selection)
	if module.is_empty():
		_open_studio(_layout)
	else:
		_open_studio(LayoutModules.as_layout(module, _layout, "框选模块蓝图", _definitions))

func _load_preset(layout: Dictionary, title: String, auto_speed: float) -> void:
	_open_layout(layout)
	var scenario: Variant = layout.get("runScenario")
	if scenario is Dictionary:
		var sc: Dictionary = scenario as Dictionary
		if sc.has("seconds") and (_options.get("seconds", DEFAULT_SECONDS) as int) < 86400:
			_options["seconds"] = sc.get("seconds", DEFAULT_SECONDS) as int
	_notice("已载入预设：%s" % title, WorkbenchStyle.ACCENT)
	if auto_speed > 0.0:
		_pending_auto_speed = auto_speed
		_simulate()

func _analyse_selection() -> void:
	if _running:
		return
	var dev_ids: Array[String] = _selected_device_ids()
	if dev_ids.is_empty():
		_notice("请先框选至少一台设备", WorkbenchStyle.BELT)
		return
	AnalyseSelectionRequest.send(_transport, _request_token(), _simulation_layout(_layout), dev_ids, _selected_route_ids(), _options)
	_notice("正在执行框选自动分析……", WorkbenchStyle.PIPE)

func _exit_isolation() -> void:
	if _running or _active_base_id.is_empty():
		return
	var selected: Array[String] = _selection.duplicate()
	var history: EditorHistory = _history
	_switch_base(_active_base_id)
	_history = history
	_selection = selected
	_sync_board()
	_set_work_phase(0 if _trace().is_empty() else 1)

func _simulate_selection() -> void:
	if _running:
		return
	var dev_ids: Array[String] = _selected_device_ids()
	if dev_ids.is_empty():
		_notice("请先框选至少一台设备", WorkbenchStyle.BELT)
		return
	_running = true
	_run_button.disabled = true
	_run_button.text = "◉ 隔离演算…"
	SimulateSelectionRequest.send(_transport, _request_token(), _simulation_layout(_layout), dev_ids, _selected_route_ids(), _options)

func _selected_device_ids() -> Array[String]:
	var ids: Array[String] = []
	for sid: String in _selection:
		if not _device(sid).is_empty():
			ids.append(sid)
	return ids

func _selected_route_ids() -> Array[String]:
	var ids: Array[String] = []
	for sid: String in _selection:
		if not _route(sid).is_empty():
			ids.append(sid)
	return ids

func _run_tour_step(step: int) -> void:
	_guide_overlay.hide()
	match step:
		0:
			_open_layout(_examples[0])
			_pending_auto_speed = 5.0
			_simulate()
		1:
			_open_tech_lab(0)
		2:
			_open_tech_lab(1)
		_:
			_open_studio(_layout)

func _local_overlap_ids() -> Dictionary:
	var hit: Dictionary = {}
	var devices: Array[Dictionary] = LayoutData.records(_layout.get("devices", []))
	var w: int = _layout.get("width", 40) as int
	var h: int = _layout.get("height", 40) as int
	var bounds: Rect2i = Rect2i(0, 0, w, h)
	var rects: Array[Rect2i] = []
	for dev: Dictionary in devices:
		var def: Dictionary = _definitions.get(dev.get("definition"), {}) as Dictionary
		rects.append(BoardGeometry.device_rect(dev, def))
	for i: int in range(devices.size()):
		var id_i: String = str(devices[i].get("id", ""))
		var bad: bool = not BoardGeometry.valid_location(_layout, devices[i], rects[i])
		if not bad:
			for j: int in range(devices.size()):
				if i != j and rects[i].intersects(rects[j]):
					bad = true
					break
		if bad:
			hit[id_i] = true
	return hit

func _local_compliance_issues() -> Array[Dictionary]:
	var issues: Array[Dictionary] = []
	var devices: Array[Dictionary] = LayoutData.records(_layout.get("devices", []))
	var w: int = _layout.get("width", 40) as int
	var h: int = _layout.get("height", 40) as int
	var bounds: Rect2i = Rect2i(0, 0, w, h)
	var rects: Array[Rect2i] = []
	for dev: Dictionary in devices:
		var def: Dictionary = _definitions.get(dev.get("definition"), {}) as Dictionary
		rects.append(BoardGeometry.device_rect(dev, def))
	for i: int in range(devices.size()):
		var id_i: String = str(devices[i].get("id", ""))
		var name_i: String = str((_definitions.get(devices[i].get("definition"), {}) as Dictionary).get("name", id_i))
		if not BoardGeometry.valid_location(_layout, devices[i], rects[i]):
			issues.append({
				"rule": "越界",
				"element": id_i,
				"message": "气矿须整体移至 AIC 外侧采集带" if devices[i].get("definition") == "gas_pump_1" else "设备「%s」(%s) 超出核心区域边界 (%d×%d)" % [name_i, id_i, w, h],
			})
		for j: int in range(i + 1, devices.size()):
			if rects[i].intersects(rects[j]):
				var id_j: String = str(devices[j].get("id", ""))
				issues.append({
					"rule": "重叠",
					"element": id_i,
					"message": "设备「%s」(%s) 与 %s 占地重叠，请先移开" % [name_i, id_i, id_j],
				})
	return issues

func _capture() -> void:
	await get_tree().process_frame
	var args: PackedStringArray = OS.get_cmdline_user_args()
	if "--capture-splash" in args:
		if not OS.get_environment("AIC_BRIDGE_JAVA").is_empty():
			var limit: int = Time.get_ticks_msec() + 10000
			while _workspace.is_empty() and Time.get_ticks_msec() < limit:
				await get_tree().process_frame
		_splash.start_boot(true)
	elif "--capture-tool" in args:
		_selection.assign(["reactor-a"])
		_sync_board()
		_place("furnance_1")
		_aim(Vector2i(24, 13), _board.pixel(Vector2(24.5, 13.5)))
	elif "--capture-settings" in args:
		_toggle_settings()
	elif "--capture-guide" in args:
		_toggle_guide()
	elif "--capture-catalog" in args:
		_toggle_catalog()
	elif "--capture-leftbar" in args:
		var alt: Dictionary = _ui_settings.duplicate(true)
		alt["bottom_build_bar"] = false
		_apply_settings(alt)
		_toggle_catalog()
	elif "--capture-studio" in args:
		_open_studio(_layout)
	elif "--capture-tech" in args:
		var deadline: int = Time.get_ticks_msec() + 12000
		while _presets_catalog.is_empty() and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		_open_tech_lab(1)
	elif "--capture-detail-furnace" in args or "--capture-detail-reactor" in args or "--capture-detail-gas" in args or "--capture-detail-array" in args:
		var deadline: int = Time.get_ticks_msec() + 45000
		while _workspace.is_empty() and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		var target_def: String = "furnance_1"
		if "--capture-detail-reactor" in args:
			target_def = "mix_pool_2"
		elif "--capture-detail-gas" in args:
			target_def = "gas_pump_1"
		elif "--capture-detail-array" in args:
			target_def = "xiranite_oven_1"
		var preview_dev: Dictionary = LayoutData.new_device("preview-dev", target_def, Vector2i(10, 10), 0)
		if target_def == "furnance_1":
			preview_dev["inputStock"] = {"item_iron_ore": 50, "item_liquid_water": 50}
			preview_dev["outputStock"] = {"item_iron_nugget": 50}
		elif target_def == "mix_pool_2":
			preview_dev["inputStock"] = {"item_iron_powder": 50, "item_xiranite_powder": 50, "item_liquid_water": 12}
		elif target_def == "xiranite_oven_1":
			preview_dev["inputStock"] = {"item_iron_nugget": 9, "item_xiranite_powder": 6}
		var definition: Dictionary = _definitions.get(target_def, {}) as Dictionary
		var recs: Array[Dictionary] = LayoutData.records(_recipes.get(target_def, []))
		if not recs.is_empty():
			preview_dev["recipeIds"] = [recs[0].get("id")]
			if target_def == "mix_pool_2" and recs.size() > 1:
				preview_dev["recipeIds"] = [recs[0].get("id"), recs[1].get("id")]
		_detail_page.display(preview_dev, definition, recs, {"status": "Running"}, _items, _layout, _definitions)
		if target_def == "furnance_1":
			_detail_page._fluid_mode = true
			_detail_page._render_all()
		_detail_overlay.show()
	elif "--capture-wuling" in args or "--capture-overview" in args or "--capture-basecfg" in args or "--capture-sim" in args:
		var deadline: int = Time.get_ticks_msec() + 45000
		while _workspace.is_empty() and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		if "--capture-overview" in args or "--capture-sim" in args:
			if "--capture-day" in args:
				_options["seconds"] = 86400
			_simulate_workspace()
			while _running:
				await get_tree().process_frame
			if _workspace_sim.is_empty():
				push_error("未取得工作区仿真结果，已跳过截图。")
				get_tree().quit(1)
				return
			if "--capture-overview" in args:
				_open_workspace_overview(2 if "--capture-warehouse" in args else 1)
			else:
				_set_work_phase(1)
				_sync_bottom_dock()
		elif "--capture-basecfg" in args:
			_open_base_config()
	await get_tree().process_frame
	await get_tree().process_frame
	await RenderingServer.frame_post_draw
	var path: String = OS.get_environment("AIC_CAPTURE_PATH")
	var canvas: Image = get_viewport().get_texture().get_image()
	var error: Error = canvas.save_png(path) if not path.is_empty() and canvas != null else FAILED
	get_tree().quit(0 if error == OK else 1)
