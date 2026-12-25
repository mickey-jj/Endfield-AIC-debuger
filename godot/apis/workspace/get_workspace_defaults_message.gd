class_name GetWorkspaceDefaultsRequest
extends RefCounted

static func send(transport: LocalTransport) -> void:
	transport.fetch("GetWorkspaceDefaultsMessage", 0, {})
