class_name SimulateSelectionRequest
extends RefCounted

static func send(transport: LocalTransport, revision: int, layout: Dictionary, device_ids: Array[String], route_ids: Array[String], options: Dictionary) -> void:
	transport.fetch("SimulateSelectionMessage", revision, {
		"revision": revision,
		"layout": layout,
		"deviceIds": device_ids,
		"routeIds": route_ids,
		"options": options,
	})
