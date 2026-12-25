class_name EditorHistory
extends RefCounted

const LIMIT: int = 80

var _past: Array[Dictionary] = []
var _future: Array[Dictionary] = []

func push(layout: Dictionary, selection: Array[String]) -> void:
	_past.append(_entry(layout, selection))
	if _past.size() > LIMIT:
		_past.pop_front()
	_future.clear()

func undo(layout: Dictionary, selection: Array[String]) -> Dictionary:
	if _past.is_empty():
		return {}
	_future.append(_entry(layout, selection))
	return _past.pop_back() as Dictionary

func redo(layout: Dictionary, selection: Array[String]) -> Dictionary:
	if _future.is_empty():
		return {}
	_past.append(_entry(layout, selection))
	return _future.pop_back() as Dictionary

static func _entry(layout: Dictionary, selection: Array[String]) -> Dictionary:
	return {"layout": layout, "selection": selection.duplicate()}
