class_name ComplianceDialog
extends PanelContainer
## 运行前合规检查闸门（严格 >= 30 号字，分页显示草稿摆放期间产生的硬性违规）。

signal dismissed
signal locate_element(element: String, base_id: String)

const PER_PAGE: int = 4

var _issues: Array[Dictionary] = []
var _page: int = 0
var _summary: Label
var _list: VBoxContainer
var _pager: Label
var _prev: Button
var _next: Button

func _ready() -> void:
	custom_minimum_size = Vector2(1300, 768)
	add_theme_stylebox_override("panel", WorkbenchStyle.modal_panel(WorkbenchStyle.ALERT, 24))
	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 12)
	add_child(root)

	var top: HBoxContainer = HBoxContainer.new()
	root.add_child(top)
	top.add_child(WorkbenchStyle.label("运行前合规检查未通过", WorkbenchStyle.FONT_HERO, WorkbenchStyle.ALERT))
	top.add_child(WorkbenchStyle.spacer())
	top.add_child(WorkbenchStyle.secondary_button("返回修复", dismissed.emit))

	_summary = WorkbenchStyle.note("", WorkbenchStyle.MUTED)
	root.add_child(_summary)
	root.add_child(HSeparator.new())

	_list = VBoxContainer.new()
	_list.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_list.add_theme_constant_override("separation", 10)
	root.add_child(_list)

	var nav: HBoxContainer = HBoxContainer.new()
	root.add_child(nav)
	_prev = WorkbenchStyle.secondary_button("上一页", func() -> void: _turn(-1))
	nav.add_child(_prev)
	_pager = WorkbenchStyle.label("", WorkbenchStyle.FONT_BODY, WorkbenchStyle.MUTED)
	nav.add_child(_pager)
	_next = WorkbenchStyle.secondary_button("下一页", func() -> void: _turn(1))
	nav.add_child(_next)

func display(issues: Array[Dictionary]) -> void:
	_issues = issues
	_page = 0
	_summary.text = "共发现 %d 项硬性违规（草稿摆放允许暂存，但运行仿真前需修复）：" % _issues.size()
	_render()

func _turn(delta: int) -> void:
	var total_pages: int = maxi(1, ceili(float(_issues.size()) / float(PER_PAGE)))
	_page = clampi(_page + delta, 0, total_pages - 1)
	_render()

func _render() -> void:
	WorkbenchStyle.clear(_list)
	var total_pages: int = maxi(1, ceili(float(_issues.size()) / float(PER_PAGE)))
	var start: int = _page * PER_PAGE
	var stop: int = mini(_issues.size(), start + PER_PAGE)
	for i: int in range(start, stop):
		var item: Dictionary = _issues[i]
		var card: PanelContainer = PanelContainer.new()
		card.add_theme_stylebox_override("panel", WorkbenchStyle.tactical_card(WorkbenchStyle.ALERT, WorkbenchStyle.CARD, 12))
		var row: HBoxContainer = HBoxContainer.new()
		card.add_child(row)
		var msg: Label = WorkbenchStyle.note("[%s] %s" % [str(item.get("rule", "合规")), str(item.get("message", ""))], WorkbenchStyle.TEXT)
		msg.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(msg)
		var elem: Variant = item.get("element")
		if elem is String and not (elem as String).is_empty():
			var eid: String = elem as String
			row.add_child(WorkbenchStyle.primary_button("⚡ 定位", func() -> void:
				dismissed.emit()
				locate_element.emit(eid, str(item.get("baseId", "")))
			))
		_list.add_child(card)
	UiMotion.stagger_children(_list, 0.03)
	_pager.text = "第 %d / %d 页" % [_page + 1, total_pages]
	_prev.disabled = _page == 0
	_next.disabled = _page >= total_pages - 1
