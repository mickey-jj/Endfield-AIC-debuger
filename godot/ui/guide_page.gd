class_name GuidePage
extends PanelContainer
## 面向未玩过游戏的评审者的 5 页导览（顶部步骤进度指示 + 战术卡片化排版 + 常驻 4 步体验栏，严格 >= 30 号字）。

signal dismissed
signal tour_requested(step: int)
signal replay_splash

const PAGES: Array[Dictionary] = [
	{
		"title": "1 / 5 · 30 秒看懂本项目",
		"lines": [
			"把它看作「工业工厂版的电路板调试器 + 示波器」。",
			"机器放在网格上，传送带运固体（30 件/分），管道运液/气（120/分）。",
			"点击「运行仿真」，Scala 3 引擎逐拍推演，精准揪出堵塞与断电根因。",
		],
	},
	{
		"title": "2 / 5 · 顺手的键鼠与右键操作",
		"lines": [
			"拖动设备可以移动它，拖动空白区域平移画布，滚轮控制缩放。",
			"右键点击任意设备即可弹出快捷菜单（旋转 / 移动 / 复制 / 停用 / 收纳）。",
			"无需记忆快捷键，顶栏可随时切换「搭建 / 仿真 / 分析」三模式。",
		],
	},
	{
		"title": "3 / 5 · 高效自助调试工具",
		"lines": [
			"暂停后点「+0.5s」逐拍检查分流，也可以加速回看长时间仿真。",
			"框选（X）：框中区域可「自动分析」净产耗，或「隔离调试」单测。",
			"草稿摆放（设置中开启）：报错仍可先摆，运行前强制合规闸门拦截。",
		],
	},
	{
		"title": "4 / 5 · 蓝图、气矿与赤石科技",
		"lines": [
			"在 AIC 外放置气矿。点泵调速，按住 Alt 点击矿点改气种，输出口可接管道。",
			"独立蓝图编辑器（F1）：隔离画布设计、保存、JSON 交换与一键部署。",
			"「案例」实验室内置 6 套配平最小体积模块 + 7 套 B 站社区「赤石科技」。",
		],
	},
	{
		"title": "5 / 5 · 四步体验产线调试",
		"lines": [
			"① 武陵末端回压：直接体验体检定位堵塞与一键跳转首异常。",
			"② 框选单测：载入配平气矿模块，查看净产耗与虚拟边界仿真。",
			"③ 独立蓝图编辑器；④ 100× 观赏「管道画画 / PWM 控电」。",
		],
	},
]

var _index: int = 0
var _heading: Label
var _step_bars: Array[ColorRect] = []
var _content: VBoxContainer
var _prev_btn: Button
var _next_btn: Button

func _ready() -> void:
	custom_minimum_size = Vector2(1380, 800)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ACCENT, 28))
	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 16)
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	_heading = WorkbenchStyle.heading("", WorkbenchStyle.FONT_HERO)
	top.add_child(_heading)
	top.add_child(WorkbenchStyle.spacer())
	top.add_child(WorkbenchStyle.secondary_button("重播开屏动画", func() -> void:
		dismissed.emit()
		replay_splash.emit()
	))
	top.add_child(WorkbenchStyle.ghost_button("关闭", dismissed.emit))

	# 顶部 5 段进度指示条
	var prog_row: HBoxContainer = HBoxContainer.new()
	prog_row.add_theme_constant_override("separation", 8)
	root.add_child(prog_row)
	for i: int in range(PAGES.size()):
		var seg: ColorRect = ColorRect.new()
		seg.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		seg.custom_minimum_size = Vector2(0, 8)
		prog_row.add_child(seg)
		_step_bars.append(seg)

	_content = VBoxContainer.new()
	_content.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_content.add_theme_constant_override("separation", 16)
	root.add_child(_content)

	# 常驻快捷体验剧本栏
	var tour_box: PanelContainer = PanelContainer.new()
	tour_box.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.PIPE, WorkbenchStyle.WELL, 14))
	root.add_child(tour_box)
	var tcol: VBoxContainer = VBoxContainer.new()
	tcol.add_theme_constant_override("separation", 10)
	tour_box.add_child(tcol)
	tcol.add_child(WorkbenchStyle.label("选择体验入口", WorkbenchStyle.FONT_MIN, WorkbenchStyle.PIPE))
	var tour_row: HBoxContainer = HBoxContainer.new()
	tcol.add_child(tour_row)
	for pair: Array in [[0, "① 堵塞体检"], [1, "② 配平模块"], [2, "③ 赤石科技"], [3, "④ 蓝图编辑"]]:
		var step_idx: int = pair[0] as int
		tour_row.add_child(WorkbenchStyle.secondary_button(str(pair[1]), func() -> void:
			dismissed.emit()
			tour_requested.emit(step_idx)
		))

	var nav: HBoxContainer = HBoxContainer.new()
	root.add_child(nav)
	_prev_btn = WorkbenchStyle.secondary_button("← 上一页", func() -> void: _go(_index - 1))
	nav.add_child(_prev_btn)
	nav.add_child(WorkbenchStyle.spacer())
	_next_btn = WorkbenchStyle.primary_button("下一页 →", func() -> void: _go(_index + 1))
	nav.add_child(_next_btn)
	_render()

func _go(target: int) -> void:
	_index = clampi(target, 0, PAGES.size() - 1)
	_render()

func _render() -> void:
	var page: Dictionary = PAGES[_index]
	_heading.text = str(page["title"])
	for i: int in range(_step_bars.size()):
		_step_bars[i].color = WorkbenchStyle.ACCENT if i <= _index else WorkbenchStyle.STROKE
	WorkbenchStyle.clear(_content)
	var accents: Array[Color] = [WorkbenchStyle.ACCENT, WorkbenchStyle.PIPE, WorkbenchStyle.OK]
	var lines: Array = page["lines"] as Array
	for i: int in range(lines.size()):
		var card: PanelContainer = PanelContainer.new()
		card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(accents[i % accents.size()], WorkbenchStyle.CARD, 16))
		card.add_child(WorkbenchStyle.note(str(lines[i]), WorkbenchStyle.TEXT))
		_content.add_child(card)
	UiMotion.stagger_children(_content, 0.04)
	_prev_btn.disabled = _index == 0
	_next_btn.disabled = _index == PAGES.size() - 1
