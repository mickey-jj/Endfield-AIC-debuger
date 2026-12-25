class_name DiagnoseBlueprintRequest
extends RefCounted

static func send(transport: LocalTransport, revision: int, layout: Dictionary) -> void:
	transport.fetch("DiagnoseBlueprintMessage", revision, {"revision": revision, "layout": layout})
