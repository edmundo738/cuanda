extends Node3D
## Phase 0 — Smoke Test 3D para validar Godot 4, renderer Compatibility,
## escala (1 unidade = 1 metro) e pipeline de importação GLB.

const GLB_TEST_PATH := "res://tests/phase0_smoke/reference_cube_1m.glb"
const AUTO_EXIT_FRAMES := 10

var _smoke_mode := false
var _frame_count := 0
var _glb_status := "nao_verificado"

@onready var _status_label: Label = $HUD/StatusLabel
@onready var _builtin_cube: MeshInstance3D = $ReferenceCubeBuiltin


func _ready() -> void:
	var user_args := OS.get_cmdline_user_args()
	_smoke_mode = "--smoke-test" in user_args or DisplayServer.get_name() == "headless"

	var version_info := Engine.get_version_info()
	var version_str := "%d.%d.%d-%s" % [
		version_info.major,
		version_info.minor,
		version_info.patch,
		version_info.status,
	]
	var renderer_method := str(
		ProjectSettings.get_setting("rendering/renderer/rendering_method", "unknown")
	)
	var adapter_name := RenderingServer.get_video_adapter_name()
	var display_driver := DisplayServer.get_name()

	print("[CUANDA][PHASE0] Godot version: ", version_str)
	print("[CUANDA][PHASE0] Display driver: ", display_driver)
	print("[CUANDA][PHASE0] Rendering method: ", renderer_method)
	print("[CUANDA][PHASE0] GPU adapter: ", adapter_name if adapter_name != "" else "headless/none")

	_verify_builtin_cube()
	_verify_glb_import()
	_update_hud(version_str, renderer_method, adapter_name)


func _process(delta: float) -> void:
	_frame_count += 1
	if _builtin_cube != null:
		_builtin_cube.rotate_y(delta * 0.5)

	if _smoke_mode and _frame_count >= AUTO_EXIT_FRAMES:
		print("[CUANDA][PHASE0] Smoke test concluido em ", _frame_count, " frames.")
		print("[CUANDA][PHASE0] Estado GLB: ", _glb_status)
		get_tree().quit(0)


func _verify_builtin_cube() -> void:
	if _builtin_cube == null or _builtin_cube.mesh == null:
		push_error("[CUANDA][PHASE0] ReferenceCubeBuiltin ausente ou sem malha.")
		return
	var aabb := _builtin_cube.mesh.get_aabb()
	print("[CUANDA][PHASE0] Cubo nativo AABB (m): ", aabb.size)


func _verify_glb_import() -> void:
	if not ResourceLoader.exists(GLB_TEST_PATH):
		_glb_status = "pendente_importacao (executa godot --headless --import ou abre no editor)"
		print("[CUANDA][PHASE0] GLB ainda nao importado pelo Godot: ", GLB_TEST_PATH)
		return

	var packed: Resource = load(GLB_TEST_PATH)
	if packed is PackedScene:
		var instance: Node = (packed as PackedScene).instantiate()
		if instance is Node3D:
			var glb_node := instance as Node3D
			glb_node.name = "ReferenceCubeGLB"
			glb_node.position = Vector3(2.0, 0.0, 0.0)
			add_child(glb_node)
			_glb_status = "importado_ok"
			print("[CUANDA][PHASE0] GLB instanciado com sucesso em (2, 0, 0).")
			return

	_glb_status = "erro_carregamento"
	push_error("[CUANDA][PHASE0] Falha ao instanciar GLB: " + GLB_TEST_PATH)


func _update_hud(version_str: String, renderer_method: String, adapter_name: String) -> void:
	if _status_label == null:
		return
	var gpu_text := adapter_name if adapter_name != "" else "headless/software"
	_status_label.text = (
		"CÚANDA — Fase 0 Smoke Test 3D\n"
		+ "Godot: %s\n" % version_str
		+ "Renderer: %s\n" % renderer_method
		+ "GPU: %s\n" % gpu_text
		+ "Escala: 1 unidade = 1 metro\n"
		+ "GLB Pipeline: %s" % _glb_status
	)
