class_name UiSfx
extends Node
## 轻量化工业交互音效（Kenney CC0 + 战术合成音效），覆盖放置、旋转、启动、扫描与抽屉交互。

const SOUND_FILES: Dictionary = {
	"place": "res://assets/audio/place.wav",
	"remove": "res://assets/audio/remove.wav",
	"tap": "res://assets/audio/tap.wav",
	"toggle": "res://assets/audio/toggle.wav",
	"warn": "res://assets/audio/warn.wav",
	"hover": "res://assets/audio/hover.wav",
	"press": "res://assets/audio/press.wav",
	"boot": "res://assets/audio/boot.wav",
	"scan": "res://assets/audio/scan.wav",
	"complete": "res://assets/audio/complete.wav",
	"drawer": "res://assets/audio/drawer.wav",
}

static var enabled: bool = true
static var _instance: UiSfx = null
var _players: Dictionary = {}

func _ready() -> void:
	_instance = self
	for key: Variant in SOUND_FILES.keys():
		var path: String = str(SOUND_FILES[key])
		if ResourceLoader.exists(path):
			var stream: Resource = load(path)
			if stream is AudioStream:
				var p: AudioStreamPlayer = AudioStreamPlayer.new()
				p.stream = stream as AudioStream
				p.volume_db = -20.0 if str(key) == "hover" else -13.0
				add_child(p)
				_players[str(key)] = p

static func play(kind: String) -> void:
	if not enabled or _instance == null:
		return
	var player: Variant = _instance._players.get(kind)
	if player is AudioStreamPlayer:
		(player as AudioStreamPlayer).play()
