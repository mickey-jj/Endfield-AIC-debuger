class_name SimulateBlueprintRequest
extends RefCounted

static func send(transport: LocalTransport, revision: int, layout: Dictionary, options: Dictionary) -> void:
	transport.fetch("SimulateBlueprintMessage", revision, {"revision": revision, "layout": layout, "options": options})
