class_name GetPresetsRequest
extends RefCounted

static func send(transport: LocalTransport) -> void:
	transport.fetch("GetPresetsMessage", 0, {}, true)
