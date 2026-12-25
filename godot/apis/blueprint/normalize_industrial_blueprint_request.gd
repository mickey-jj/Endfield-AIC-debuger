extends RefCounted

static func send(transport: LocalTransport, revision: int, blueprint: Dictionary) -> void:
	transport.fetch("NormalizeIndustrialBlueprintMessage", revision, {
		"revision": revision,
		"blueprint": blueprint
	})
