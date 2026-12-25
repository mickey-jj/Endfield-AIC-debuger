class_name GameAssets
extends RefCounted
## 官方写实游戏美术资源加载器：
## 统一管理 3D 俯视建筑贴图（sprites）、原版建造栏 3D 图标（device-icons）、
## 200+ 真实物品图标（item-icons）与写实物流传送带/管道图集（logistics）。

const MANIFEST_PATH: String = "res://assets/game/asset_manifest.json"
const LOGISTICS_ATLAS_PATH: String = "res://assets/game/logistics/baked-static.webp"

static var _ready: bool = false
static var _manifest: Dictionary = {}
static var _sprites: Dictionary = {}
static var _device_icons: Dictionary = {}
static var _item_icons: Dictionary = {}
static var _logistics_tex: Texture2D = null

static func _ensure_loaded() -> void:
	if _ready:
		return
	_ready = true
	if not FileAccess.file_exists(MANIFEST_PATH):
		return
	var text: String = FileAccess.get_file_as_string(MANIFEST_PATH)
	var parsed: Variant = JSON.parse_string(text)
	if parsed is Dictionary:
		_manifest = parsed as Dictionary

static func _load_tex(res_path: String) -> Texture2D:
	if res_path.is_empty():
		return null
	if ResourceLoader.exists(res_path):
		var loaded: Resource = load(res_path)
		if loaded is Texture2D:
			return loaded as Texture2D
	var abs_path: String = ProjectSettings.globalize_path(res_path)
	if FileAccess.file_exists(abs_path):
		var img: Image = Image.new()
		if img.load(abs_path) == OK:
			return ImageTexture.create_from_image(img)
	return null

static func building_sprite(def_id: String) -> Texture2D:
	_ensure_loaded()
	if _sprites.has(def_id):
		return _sprites[def_id] as Texture2D
	var sprites_map: Dictionary = _manifest.get("sprites", {}) as Dictionary
	var path: String = str(sprites_map.get(def_id, ""))
	var tex: Texture2D = _load_tex(path)
	if tex == null:
		# 1x1 物流分汇流/桥/准入口等没有独立俯视大图的，使用其真实官方设备图标
		tex = device_icon(def_id)
	_sprites[def_id] = tex
	return tex

static func device_icon(def_id: String) -> Texture2D:
	_ensure_loaded()
	if _device_icons.has(def_id):
		return _device_icons[def_id] as Texture2D
	var icons_map: Dictionary = _manifest.get("deviceIcons", {}) as Dictionary
	var path: String = str(icons_map.get(def_id, ""))
	var tex: Texture2D = _load_tex(path)
	if tex == null:
		var sprites_map: Dictionary = _manifest.get("sprites", {}) as Dictionary
		tex = _load_tex(str(sprites_map.get(def_id, "")))
	_device_icons[def_id] = tex
	return tex

static func item_icon(item_id: String) -> Texture2D:
	_ensure_loaded()
	if item_id.is_empty():
		return null
	if _item_icons.has(item_id):
		return _item_icons[item_id] as Texture2D
	var items_map: Dictionary = _manifest.get("itemIcons", {}) as Dictionary
	var path: String = str(items_map.get(item_id, ""))
	var tex: Texture2D = _load_tex(path)
	_item_icons[item_id] = tex
	return tex

static func logistics_atlas() -> Texture2D:
	_ensure_loaded()
	if _logistics_tex == null:
		_logistics_tex = _load_tex(LOGISTICS_ATLAS_PATH)
	return _logistics_tex

static func logistics_rect(frame_name: String) -> Rect2:
	_ensure_loaded()
	var atlas: Dictionary = _manifest.get("logisticsAtlas", {}) as Dictionary
	var frames: Dictionary = atlas.get("frames", {}) as Dictionary
	var entry: Variant = frames.get(frame_name)
	if entry is Dictionary:
		var r: Array = (entry as Dictionary).get("rect", []) as Array
		if r.size() == 4:
			return Rect2(r[0] as float, r[1] as float, r[2] as float, r[3] as float)
	return Rect2()
