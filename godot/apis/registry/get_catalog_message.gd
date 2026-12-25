class_name GetCatalogRequest
extends RefCounted

static func send(transport: LocalTransport) -> void:
	transport.fetch("GetCatalogMessage", 0, {}, true)
