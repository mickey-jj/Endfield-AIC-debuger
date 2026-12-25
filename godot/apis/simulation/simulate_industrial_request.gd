extends RefCounted

static func send(transport: LocalTransport, revision: int, blueprint: Dictionary, seconds: int) -> void:
	transport.fetch("SimulateIndustrialMessage", revision, {
		"revision": revision, "blueprint": blueprint, "seconds": seconds
	})
