class_name LocalTransport
extends Node

signal received(operation: String, revision: int, response: Dictionary, error: String)
signal progress(operation: String, revision: int, lines: PackedStringArray)

var address: String = "http://127.0.0.1:8787"
var _java: String = ""
var _classpath: String = ""
var _job_directory: String = ""
var _next_job: int = 0
var _jobs: Dictionary = {}

func _ready() -> void:
	var configured: String = OS.get_environment("AIC_PORT")
	if configured.is_valid_int() and configured.to_int() in range(1, 65536):
		address = "http://127.0.0.1:%s" % configured
	_java = OS.get_environment("AIC_BRIDGE_JAVA")
	_classpath = OS.get_environment("AIC_BRIDGE_CLASSPATH")
	_job_directory = OS.get_environment("AIC_BRIDGE_DIR")
	set_process(false)

func fetch(operation: String, revision: int, payload: Dictionary = {}, use_get: bool = false) -> void:
	if not _java.is_empty() and not _classpath.is_empty() and not _job_directory.is_empty():
		_launch_local(operation, revision, payload)
	else:
		_send_http(operation, revision, payload, use_get)

func _send_http(operation: String, revision: int, payload: Dictionary, use_get: bool) -> void:
	var request: HTTPRequest = HTTPRequest.new()
	request.timeout = 0.0 if operation.begins_with("Simulate") else 12.0
	request.body_size_limit = 16 * 1024 * 1024
	add_child(request)
	request.request_completed.connect(_handle.bind(request, operation, revision))
	var route: String = operation.trim_suffix("Message").to_lower()
	var kind: HTTPClient.Method = HTTPClient.METHOD_GET if use_get else HTTPClient.METHOD_POST
	var headers: PackedStringArray = PackedStringArray(["Content-Type: application/json"])
	var error: Error = request.request(address + "/api/" + route, headers, kind, "" if use_get else JSON.stringify(payload))
	if error != OK:
		request.queue_free()
		received.emit(operation, revision, {}, error_string(error))

func _handle(result: int, status: int, _headers: PackedStringArray, body: PackedByteArray,
		request: HTTPRequest, operation: String, revision: int) -> void:
	request.queue_free()
	if result != HTTPRequest.RESULT_SUCCESS:
		received.emit(operation, revision, {}, "Scala 服务未连接")
	else:
		_finish(operation, revision, JSON.parse_string(body.get_string_from_utf8()), status >= 200 and status < 300)

func _launch_local(operation: String, revision: int, payload: Dictionary) -> void:
	_next_job += 1
	var basename: String = _job_directory.path_join("%s-%s" % [OS.get_process_id(), _next_job])
	var input: String = basename + ".request.json"
	var output: String = basename + ".response.json"
	var file: FileAccess = FileAccess.open(input, FileAccess.WRITE)
	if file == null:
		received.emit(operation, revision, {}, "无法写入本地请求目录")
		return
	file.store_string(JSON.stringify(payload))
	file.close()
	var process_id: int = OS.create_process(_java, PackedStringArray(["-Xmx1g", "-cp", _classpath,
		"services.system.api.LocalMain", operation, input, output]))
	if process_id < 0:
		DirAccess.remove_absolute(input)
		received.emit(operation, revision, {}, "无法启动本地 Scala 进程")
		return
	var job := {"input": input, "output": output, "sent": Time.get_ticks_msec(),
		"operation": operation, "revision": revision, "consumed": 0}
	if operation.ends_with("StreamMessage"):
		job["progress_path"] = output + ".progress"
	_jobs[process_id] = job
	set_process(true)

func _process(_delta: float) -> void:
	for key: Variant in _jobs.keys():
		var process_id: int = key as int
		var job: Dictionary = _jobs[process_id] as Dictionary
		var output: String = job.get("output", "") as String
		var operation: String = job.get("operation", "") as String
		var revision: int = job.get("revision", 0) as int
		var expired: bool = not operation.begins_with("Simulate") and Time.get_ticks_msec() - (job.get("sent", 0) as int) > 25000
		if job.has("progress_path"):
			var new_lines: PackedStringArray = _consume_progress(job)
			if not new_lines.is_empty():
				progress.emit(operation, revision, new_lines)
		if FileAccess.file_exists(output):
			var document: Dictionary = LayoutData.read(output)
			_remove_job(process_id, job)
			_finish(operation, revision, document, not document.has("message"))
		elif expired or not OS.is_process_running(process_id):
			if expired:
				OS.kill(process_id)
			_remove_job(process_id, job)
			received.emit(operation, revision, {}, "本地计算进程未返回结果")
	if _jobs.is_empty():
		set_process(false)

# 读取进度文件中尚未消费的完整 JSONL 行（按字节偏移推进）。
func _consume_progress(job: Dictionary) -> PackedStringArray:
	var path: String = job.get("progress_path", "") as String
	var consumed: int = job.get("consumed", 0) as int
	var file: FileAccess = FileAccess.open(path, FileAccess.READ)
	if file == null:
		return PackedStringArray()
	var size: int = file.get_length()
	if size <= consumed:
		file.close()
		return PackedStringArray()
	file.seek(consumed)
	var chunk: String = file.get_as_text()
	file.close()
	# 只消费到最后一行换行为止；未写完的半行留给下次。
	var cut: int = chunk.rfind("
")
	if cut < 0:
		return PackedStringArray()
	var complete := chunk.substr(0, cut)
	job["consumed"] = consumed + cut + 1
	var lines := PackedStringArray()
	for line: String in complete.split("
"):
		if not line.strip_edges().is_empty():
			lines.append(line)
	return lines

func _remove_job(process_id: int, job: Dictionary) -> void:
	_jobs.erase(process_id)
	var input: String = job.get("input", "") as String
	var output: String = job.get("output", "") as String
	for path: String in [input, output, output + ".tmp"]:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)

func _finish(operation: String, revision: int, decoded: Variant, success: bool) -> void:
	if not decoded is Dictionary or (decoded as Dictionary).is_empty():
		received.emit(operation, revision, {}, "服务响应格式无效")
	elif not success:
		var failure: Dictionary = decoded as Dictionary
		received.emit(operation, revision, {}, failure.get("message", "请求失败") as String)
	else:
		received.emit(operation, revision, decoded as Dictionary, "")

func _exit_tree() -> void:
	for key: Variant in _jobs.keys():
		var pid: int = key as int
		if OS.is_process_running(pid):
			OS.kill(pid)
		_remove_job(pid, _jobs[pid] as Dictionary)
