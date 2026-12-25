class_name WorkbenchStyle
extends RefCounted
## ReEnd-Components + ak-ui 终末地切角工业 HUD 主题规范：
## - 直角 / 45° 斜切角面板（ChamferStyleBox，彻底淘汰圆角）+ 四角准星括号
## - 严格 90% 炭黑灰阶 + 10% 战术黄 (#F2EA28) 克制分层：常驻结构面板纯炭黑灰配钢灰准星，仅主操作与激活态使用战术黄
## - 轻微磨砂透明浮层（frosted_overlay.gdshader）+ 120ms 机械感 Tween 动效
## - 严格遵守根目录规范：全界面字号 >= 30，信息多时拆分独立页面/分页，不缩字硬塞

const BG: Color = Color("#0D1013")
const WELL: Color = Color("#0A0D10", 0.94)
const PANEL: Color = Color("#12161B", 0.86)
const PANEL_SOLID: Color = Color("#14191F", 0.94)
const CARD: Color = Color("#1A2026", 0.92)
const CARD_HOVER: Color = Color("#242C34", 0.97)
const GHOST_HOVER: Color = Color("#20272F", 0.84)
const STROKE: Color = Color("#2C353E", 0.95)
const STROKE_BRIGHT: Color = Color("#4B5764", 1.0)
const BRACKET: Color = Color("#616F7D", 0.95) # 90% 炭黑灰体系中的冷钢灰四角准星括号
const TEXT: Color = Color("#F0F4F7")
const MUTED: Color = Color("#ABB7C0")
const ACCENT: Color = Color("#F2EA28") # 10% 终末地战术黄，克制用于主操作与当前激活项
const ACCENT_INK: Color = Color("#0E1216")
const BELT: Color = Color("#E8A440")
const PIPE: Color = Color("#4CC8DF")
const ALERT: Color = Color("#F45B60")
const OK: Color = Color("#48D17B")

const FONT_MIN: int = 30
const FONT_BODY: int = 30
const FONT_TITLE: int = 36
const FONT_HERO: int = 44
const FONT_KPI: int = 50

const SANS_RAW: FontFile = preload("res://assets/NotoSansSC-Variable.ttf")
const MONO_RAW: FontFile = preload("res://assets/JetBrainsMono-Regular.ttf")
const MONO_MED: FontFile = preload("res://assets/JetBrainsMono-Medium.ttf")
const RAJDHANI_BOLD: FontFile = preload("res://assets/Rajdhani-Bold.ttf")

static var _sans_med: FontVariation = null
static var _frosted_shader: Shader = null

static func sans_font() -> Font:
	if _sans_med == null:
		_sans_med = FontVariation.new()
		_sans_med.base_font = SANS_RAW
		_sans_med.variation_opentype = {TextServerManager.get_primary_interface().name_to_tag("weight"): 480}
	return _sans_med

static func frosted_material(blur_px: float = 2.4, tint: Color = Color(0.05, 0.065, 0.08, 0.72)) -> ShaderMaterial:
	if _frosted_shader == null and ResourceLoader.exists("res://assets/shaders/frosted_overlay.gdshader"):
		var res: Resource = load("res://assets/shaders/frosted_overlay.gdshader")
		if res is Shader:
			_frosted_shader = res as Shader
	if _frosted_shader == null:
		return null
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.shader = _frosted_shader
	mat.set_shader_parameter("blur_radius", blur_px)
	mat.set_shader_parameter("tint_color", tint)
	return mat

static func box(fill: Color, border: Color, padding: int = 12, chamfer: int = 0) -> ChamferStyleBox:
	var style: ChamferStyleBox = ChamferStyleBox.new()
	style.bg_color = fill
	style.border_color = border
	style.border_width = 1.2
	style.cut_tl = 0.0
	style.cut_tr = float(chamfer)
	style.cut_br = 0.0
	style.cut_bl = float(chamfer)
	style.content_margin_left = float(padding)
	style.content_margin_right = float(padding)
	style.content_margin_top = 0.0 if padding == 0 else float(maxi(padding - 2, 2))
	style.content_margin_bottom = 0.0 if padding == 0 else float(maxi(padding - 2, 2))
	return style

static func hud_panel(fill: Color = PANEL, padding: int = 10, focal: bool = false, chamfer: int = 14) -> ChamferStyleBox:
	var style: ChamferStyleBox = box(fill, STROKE_BRIGHT if focal else STROKE, padding, chamfer)
	style.draw_brackets = true
	style.bracket_color = ACCENT if focal else BRACKET
	style.bracket_len = 12.0
	style.bracket_width = 2.0
	style.draw_crosshair_ticks = true
	return style

static func modal_panel(accent_bracket: Color = ACCENT, padding: int = 24) -> ChamferStyleBox:
	var style: ChamferStyleBox = box(Color("#12171C"), STROKE_BRIGHT, padding, 14)
	style.border_width = 1.5
	style.draw_brackets = true
	style.bracket_color = accent_bracket
	style.bracket_len = 16.0
	style.bracket_width = 2.4
	style.draw_crosshair_ticks = false
	style.left_bar_width = 3.0
	style.left_bar_color = accent_bracket
	return style

static func tactical_card(accent_left: Color = BRACKET, fill: Color = CARD, padding: int = 14) -> ChamferStyleBox:
	var style: ChamferStyleBox = box(fill, STROKE, padding, 0)
	style.cut_br = 4.0
	style.left_bar_width = 3.0
	style.left_bar_color = accent_left
	style.draw_brackets = false
	style.bracket_color = STROKE_BRIGHT if accent_left == BRACKET else accent_left
	style.bracket_len = 9.0
	style.bracket_width = 1.6
	return style

static func accent_box(padding: int = 14) -> ChamferStyleBox:
	var style: ChamferStyleBox = box(ACCENT, ACCENT.lightened(0.18), padding, 12)
	style.border_width = 1.5
	style.specular_top = Color(1.0, 1.0, 1.0, 0.30)
	style.draw_brackets = true
	style.bracket_color = Color("#FFFFFF", 0.72)
	style.bracket_len = 8.0
	style.bracket_width = 1.6
	return style

static func theme_for_project() -> Theme:
	var result: Theme = Theme.new()
	var font: Font = sans_font()
	result.default_font = font
	result.default_font_size = FONT_BODY
	for kind: String in ["Label", "Button", "CheckButton", "OptionButton", "LineEdit", "SpinBox", "TabBar", "TextEdit", "PopupMenu"]:
		result.set_font("font", kind, font)
		result.set_font_size("font_size", kind, FONT_BODY)
	result.set_color("font_color", "Label", TEXT)
	result.set_stylebox("panel", "PanelContainer", hud_panel(PANEL_SOLID, 16, false, 14))

	var btn_norm: ChamferStyleBox = box(CARD, STROKE, 12, 0)
	btn_norm.cut_br = 9.0
	var btn_hov: ChamferStyleBox = box(CARD_HOVER, STROKE_BRIGHT, 12, 0)
	btn_hov.cut_br = 9.0
	btn_hov.left_bar_width = 3.0
	btn_hov.left_bar_color = ACCENT
	var btn_prs: ChamferStyleBox = box(Color("#252B19", 0.96), ACCENT, 12, 0)
	btn_prs.cut_br = 9.0
	btn_prs.left_bar_width = 3.0
	btn_prs.left_bar_color = ACCENT
	var btn_dis: ChamferStyleBox = box(Color("#12161A", 0.75), Color("#20272E"), 12, 0)
	btn_dis.cut_br = 9.0

	result.set_stylebox("normal", "Button", btn_norm)
	result.set_stylebox("hover", "Button", btn_hov)
	result.set_stylebox("pressed", "Button", btn_prs)
	result.set_stylebox("disabled", "Button", btn_dis)
	result.set_color("font_color", "Button", TEXT)
	result.set_color("font_hover_color", "Button", Color("#FFFFFF"))
	result.set_color("font_pressed_color", "Button", ACCENT)
	result.set_color("font_disabled_color", "Button", Color("#56616B"))

	result.set_stylebox("normal", "OptionButton", btn_norm)
	result.set_stylebox("hover", "OptionButton", btn_hov)
	var le_norm: ChamferStyleBox = box(WELL, STROKE_BRIGHT, 10, 0)
	le_norm.cut_br = 8.0
	le_norm.border_width = 1.6
	le_norm.draw_brackets = true
	le_norm.bracket_color = BRACKET
	le_norm.bracket_len = 6.0
	le_norm.bracket_width = 1.4
	var le_focus: ChamferStyleBox = box(Color("#12181E", 0.98), ACCENT, 10, 0)
	le_focus.cut_br = 8.0
	le_focus.border_width = 2.0
	le_focus.draw_brackets = true
	le_focus.bracket_color = ACCENT
	le_focus.bracket_len = 7.0
	le_focus.bracket_width = 1.8
	var te_norm: ChamferStyleBox = box(WELL, STROKE_BRIGHT, 12, 0)
	te_norm.cut_br = 10.0
	te_norm.border_width = 1.6
	var te_focus: ChamferStyleBox = box(Color("#12181E", 0.98), ACCENT, 12, 0)
	te_focus.cut_br = 10.0
	te_focus.border_width = 2.0
	result.set_stylebox("normal", "LineEdit", le_norm)
	result.set_stylebox("focus", "LineEdit", le_focus)
	result.set_stylebox("read_only", "LineEdit", le_norm)
	result.set_stylebox("normal", "TextEdit", te_norm)
	result.set_stylebox("focus", "TextEdit", te_focus)

	var pop_panel: ChamferStyleBox = hud_panel(PANEL_SOLID, 10, false, 12)
	var pop_hov: ChamferStyleBox = box(CARD_HOVER, STROKE_BRIGHT, 8, 0)
	pop_hov.left_bar_width = 3.0
	pop_hov.left_bar_color = ACCENT
	result.set_stylebox("panel", "PopupMenu", pop_panel)
	result.set_stylebox("hover", "PopupMenu", pop_hov)
	result.set_color("font_color", "PopupMenu", TEXT)
	result.set_color("font_hover_color", "PopupMenu", ACCENT)
	result.set_color("font_color", "LineEdit", TEXT)
	result.set_color("font_placeholder_color", "LineEdit", MUTED)

	var chk_norm: ChamferStyleBox = box(Color(0.0, 0.0, 0.0, 0.0), Color(0.0, 0.0, 0.0, 0.0), 10, 0)
	var chk_hov: ChamferStyleBox = box(GHOST_HOVER, STROKE, 10, 0)
	var chk_prs: ChamferStyleBox = box(Color("#1A2026", 0.55), Color(0.0, 0.0, 0.0, 0.0), 10, 0)
	chk_prs.left_bar_width = 3.0
	chk_prs.left_bar_color = ACCENT
	var chk_hprs: ChamferStyleBox = box(GHOST_HOVER, STROKE_BRIGHT, 10, 0)
	chk_hprs.left_bar_width = 3.0
	chk_hprs.left_bar_color = ACCENT
	result.set_stylebox("normal", "CheckButton", chk_norm)
	result.set_stylebox("hover", "CheckButton", chk_hov)
	result.set_stylebox("pressed", "CheckButton", chk_prs)
	result.set_stylebox("hover_pressed", "CheckButton", chk_hprs)
	result.set_color("font_color", "CheckButton", MUTED)
	result.set_color("font_hover_color", "CheckButton", TEXT)
	result.set_color("font_pressed_color", "CheckButton", TEXT)
	result.set_color("font_hover_pressed_color", "CheckButton", TEXT)
	result.set_constant("separation", "VBoxContainer", 12)
	result.set_constant("separation", "HBoxContainer", 10)
	return result

static func label(text: String, size: int = FONT_BODY, tint: Color = TEXT) -> Label:
	var safe_size: int = maxi(size, FONT_MIN)
	var result: Label = Label.new()
	result.text = text
	result.add_theme_font_override("font", sans_font())
	result.add_theme_font_size_override("font_size", safe_size)
	result.add_theme_color_override("font_color", tint)
	return result

static func kpi_label(text: String, size: int = FONT_KPI, tint: Color = ACCENT) -> Label:
	var safe_size: int = maxi(size, FONT_MIN)
	var result: Label = Label.new()
	result.text = text
	result.add_theme_font_override("font", RAJDHANI_BOLD)
	result.add_theme_font_size_override("font_size", safe_size)
	result.add_theme_color_override("font_color", tint)
	return result

static func mono_label(text: String, size: int = FONT_BODY, tint: Color = TEXT) -> Label:
	var safe_size: int = maxi(size, FONT_MIN)
	var result: Label = Label.new()
	result.text = text
	result.add_theme_font_override("font", MONO_MED)
	result.add_theme_font_size_override("font_size", safe_size)
	result.add_theme_color_override("font_color", tint)
	return result

static var _bold: FontVariation

static func title_font() -> Font:
	if _bold == null:
		_bold = FontVariation.new()
		_bold.base_font = SANS_RAW
		_bold.variation_opentype = {TextServerManager.get_primary_interface().name_to_tag("weight"): 680}
	return _bold

static func heading(text: String, size: int = FONT_TITLE) -> Label:
	var title := label(text, maxi(size, FONT_TITLE), TEXT)
	title.add_theme_font_override("font",title_font())
	return title

static func note(text: String, tint: Color = TEXT) -> Label:
	var result: Label = label(text, FONT_BODY, tint)
	result.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	return result

static func framed_text(text: String, tint: Color = TEXT, border_col: Color = STROKE_BRIGHT, padding: int = 10) -> PanelContainer:
	var frame: PanelContainer = PanelContainer.new()
	var sb: ChamferStyleBox = box(Color("#0E1318", 0.92), border_col, padding, 0)
	sb.cut_br = 8.0
	sb.border_width = 1.5
	frame.add_theme_stylebox_override("panel", sb)
	var lbl: Label = label(text, FONT_BODY, tint)
	lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	frame.add_child(lbl)
	return frame

static func text_badge(text: String, tint: Color = TEXT, border_col: Color = STROKE_BRIGHT) -> PanelContainer:
	var frame: PanelContainer = PanelContainer.new()
	var sb: ChamferStyleBox = box(Color("#10161C", 0.92), border_col, 8, 0)
	sb.cut_tr = 6.0
	sb.cut_bl = 6.0
	sb.border_width = 1.4
	frame.add_theme_stylebox_override("panel", sb)
	var lbl: Label = mono_label(text, FONT_MIN, tint)
	frame.add_child(lbl)
	return frame

static func button(text: String, trigger: Callable) -> Button:
	var result: Button = Button.new()
	result.text = text
	result.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	result.focus_mode = Control.FOCUS_NONE
	result.pressed.connect(trigger)
	UiMotion.attach_button_motion(result)
	return result

static func secondary_button(text: String, trigger: Callable) -> Button:
	var result: Button = button(text, trigger)
	var norm: ChamferStyleBox = box(CARD, STROKE_BRIGHT, 12, 0)
	norm.cut_br = 10.0
	var hov: ChamferStyleBox = box(CARD_HOVER, ACCENT, 12, 0)
	hov.cut_br = 10.0
	hov.left_bar_width = 3.0
	hov.left_bar_color = ACCENT
	result.add_theme_stylebox_override("normal", norm)
	result.add_theme_stylebox_override("hover", hov)
	return result

static func ghost_button(text: String, trigger: Callable) -> Button:
	var result: Button = button(text, trigger)
	var norm: ChamferStyleBox = box(Color(0.0, 0.0, 0.0, 0.0), Color(0.0, 0.0, 0.0, 0.0), 10, 0)
	norm.shadow_color = Color(0.0, 0.0, 0.0, 0.0)
	var hov: ChamferStyleBox = box(GHOST_HOVER, STROKE, 10, 0)
	hov.cut_br = 7.0
	var prs: ChamferStyleBox = box(Color("#212817", 0.92), ACCENT, 10, 0)
	prs.cut_br = 7.0
	result.add_theme_stylebox_override("normal", norm)
	result.add_theme_stylebox_override("hover", hov)
	result.add_theme_stylebox_override("pressed", prs)
	result.add_theme_color_override("font_color", Color("#C5CFD8"))
	result.add_theme_color_override("font_hover_color", Color("#FFFFFF"))
	return result

static func primary_button(text: String, trigger: Callable) -> Button:
	var result: Button = button(text, trigger)
	result.add_theme_stylebox_override("normal", accent_box(14))
	var hov: ChamferStyleBox = box(ACCENT.lightened(0.12), Color("#FFFFFF"), 14, 12)
	hov.draw_brackets = true
	hov.bracket_color = Color("#FFFFFF")
	hov.bracket_len = 9.0
	var prs: ChamferStyleBox = box(ACCENT.darkened(0.12), ACCENT, 14, 12)
	result.add_theme_stylebox_override("hover", hov)
	result.add_theme_stylebox_override("pressed", prs)
	result.add_theme_color_override("font_color", ACCENT_INK)
	result.add_theme_color_override("font_hover_color", ACCENT_INK)
	result.add_theme_color_override("font_pressed_color", ACCENT_INK)
	return result

static func apply_tab_style(btn: Button, active: bool) -> void:
	if active:
		var sb: ChamferStyleBox = box(Color("#1F2519", 0.94), STROKE_BRIGHT, 12, 0)
		sb.cut_tr = 8.0
		sb.bottom_bar_width = 3.5
		sb.bottom_bar_color = ACCENT
		btn.add_theme_stylebox_override("normal", sb)
		btn.add_theme_stylebox_override("hover", sb)
		btn.add_theme_color_override("font_color", ACCENT)
		btn.add_theme_color_override("font_hover_color", Color("#FFFFFF"))
	else:
		var off_sb: ChamferStyleBox = box(Color(0.08, 0.10, 0.12, 0.55), STROKE, 12, 0)
		off_sb.bottom_bar_width = 1.5
		off_sb.bottom_bar_color = STROKE
		var hov_sb: ChamferStyleBox = box(GHOST_HOVER, STROKE_BRIGHT, 12, 0)
		btn.add_theme_stylebox_override("normal", off_sb)
		btn.add_theme_stylebox_override("hover", hov_sb)
		btn.add_theme_color_override("font_color", MUTED)
		btn.add_theme_color_override("font_hover_color", TEXT)

static func apply_segment_style(btn: Button, active: bool) -> void:
	if active:
		var sb: ChamferStyleBox = box(Color("#222819", 0.96), STROKE_BRIGHT, 12, 0)
		sb.bottom_bar_width = 3.5
		sb.bottom_bar_color = ACCENT
		sb.draw_brackets = true
		sb.bracket_color = ACCENT
		sb.bracket_len = 6.0
		sb.bracket_width = 1.6
		btn.add_theme_stylebox_override("normal", sb)
		btn.add_theme_stylebox_override("hover", sb)
		btn.add_theme_color_override("font_color", ACCENT)
		btn.add_theme_color_override("font_hover_color", Color("#FFFFFF"))
	else:
		var off_sb: ChamferStyleBox = box(Color(0.0, 0.0, 0.0, 0.0), Color(0.0, 0.0, 0.0, 0.0), 12, 0)
		off_sb.shadow_color = Color(0.0, 0.0, 0.0, 0.0)
		var hov_sb: ChamferStyleBox = box(GHOST_HOVER, STROKE, 12, 0)
		btn.add_theme_stylebox_override("normal", off_sb)
		btn.add_theme_stylebox_override("hover", hov_sb)
		btn.add_theme_color_override("font_color", MUTED)
		btn.add_theme_color_override("font_hover_color", TEXT)

static func spacer() -> Control:
	var box_here: Control = Control.new()
	box_here.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	box_here.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return box_here

static func clear(node: Node) -> void:
	for child: Node in node.get_children():
		node.remove_child(child)
		child.queue_free()
