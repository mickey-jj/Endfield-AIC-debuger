class_name DiagnoseWorkspaceRequest
extends RefCounted

static func send(transport: LocalTransport, revision: int, workspace: Dictionary, options: Dictionary = {}) -> void:
	transport.fetch("DiagnoseWorkspaceMessage", revision, {
		"revision": revision,
		"workspace": workspace,
		"options": options if not options.is_empty() else null,
	})
