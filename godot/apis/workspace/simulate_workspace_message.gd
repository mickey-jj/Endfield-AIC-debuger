class_name SimulateWorkspaceRequest
extends RefCounted

static func send(transport: LocalTransport, revision: int, workspace: Dictionary, options: Dictionary) -> void:
	transport.fetch("SimulateWorkspaceMessage", revision, {
		"revision": revision,
		"workspace": workspace,
		"options": options,
	})
