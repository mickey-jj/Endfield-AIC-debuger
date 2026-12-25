extends Control

signal picked(key: String)
var model: Dictionary
var document: Dictionary
var selected := ""
var scale_px := 1.0
var offset := Vector2.ZERO
var start := Vector2.ZERO
var dragging := false

func _ready() -> void:
	clip_contents = true
	resized.connect(fit)

func display(data: Dictionary, geometry: Dictionary) -> void:
	document = data
	model = geometry
	selected = ""
	dragging = false
	fit()

func fit() -> void:
	if model.is_empty():
		return
	var bounds: Rect2i = model.bounds
	scale_px = maxf(0.25, minf((size.x - 32) / bounds.size.x, (size.y - 32) / bounds.size.y))
	offset = size * 0.5 - (Vector2(bounds.position) + Vector2(bounds.size) * 0.5) * scale_px
	queue_redraw()

func _gui_input(event: InputEvent) -> void:
	if model.is_empty():
		return
	if event is InputEventMouseMotion and dragging:
		offset += (event as InputEventMouseMotion).relative
		queue_redraw()
	if not event is InputEventMouseButton:
		return
	var mouse := event as InputEventMouseButton
	if mouse.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN] and mouse.pressed:
		var previous := scale_px
		scale_px = clampf(scale_px * (1.25 if mouse.button_index == MOUSE_BUTTON_WHEEL_UP else 0.8), 0.25, 180.0)
		offset = mouse.position - (mouse.position - offset) * (scale_px / previous)
	elif mouse.button_index == MOUSE_BUTTON_LEFT:
		dragging = mouse.pressed
		if dragging:
			start = mouse.position
		elif start.distance_to(mouse.position) < 5.0:
			var cell := Vector2i(((mouse.position - offset) / scale_px).floor())
			for key: String in document.entityOrder:
				if (model.shapes[key].rect as Rect2i).has_point(cell):
					selected = key
					picked.emit(key)
					break
	accept_event()
	queue_redraw()

func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), WorkbenchStyle.WELL)
	if model.is_empty():
		return
	var visible_area := Rect2(Vector2.ZERO,size)
	if scale_px > 14:
		for x: int in range(ceili(size.x / scale_px)):
			var xx := fposmod(offset.x,scale_px) + x * scale_px
			draw_line(Vector2(xx,0),Vector2(xx,size.y),WorkbenchStyle.CARD)
		for y: int in range(ceili(size.y / scale_px)):
			var yy := fposmod(offset.y,scale_px) + y * scale_px
			draw_line(Vector2(0,yy),Vector2(size.x,yy),WorkbenchStyle.CARD)
	var focus := Rect2()
	for key: String in document.entityOrder:
		var shape: Dictionary = model.shapes[key]
		var raw: Rect2i = shape.rect
		var box := Rect2(offset + Vector2(raw.position) * scale_px, Vector2(raw.size) * scale_px)
		if not box.intersects(visible_area):
			continue
		var entity: Dictionary = document.entities[key]
		var kind: String = entity.definitionId
		var color := WorkbenchStyle.PIPE if kind.begins_with("pipe_") else WorkbenchStyle.BELT
		if shape.line:
			var angle := deg_to_rad(entity.rotation as float)
			var dir := (Vector2.UP if kind.contains("turn_cw") else Vector2.RIGHT).rotated(angle)
			var tail := -dir
			if kind.contains("turn_"):
				tail = (Vector2.UP if kind.contains("ccw") else Vector2.RIGHT).rotated(angle)
			draw_polyline(PackedVector2Array([box.get_center()+tail*scale_px*0.51, box.get_center(), box.get_center()+dir*scale_px*0.51]),color,maxf(1.0, scale_px * 0.46))
		else:
			var paint := WorkbenchStyle.ALERT if shape.missing else (color if kind.begins_with("log_") or kind.begins_with("pipe_") else WorkbenchStyle.TEXT)
			draw_rect(box.grow(-0.4),paint.darkened(0.62))
			draw_rect(box.grow(-0.4),paint,false,1.0)
			if box.size.x >= 122 and box.size.y >= 48:
				draw_string(WorkbenchStyle.sans_font(), box.position+Vector2(5,box.size.y/2+10),str(shape.name),HORIZONTAL_ALIGNMENT_CENTER,box.size.x-10,30)
		if selected == key:
			focus = box
	if focus.has_area():
		draw_rect(focus.grow(2),WorkbenchStyle.ACCENT,false,3.0)

