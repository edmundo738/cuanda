#include "cuanda/ecs.hpp"

#include <iostream>

namespace cuanda {

WorldScene WorldScene::build_phase0_test_grounds(const std::string& repo_root) {
    WorldScene scene;
    scene.name = "Cuanda Test Grounds — Engine Phase 0 Lab";

    uint32_t next_id = 1;
    auto add_box = [&](const std::string& name, const std::string& tag,
                       Vec3 pos, Vec3 size, Vec3 color,
                       bool solid = true, bool climbable = false,
                       bool interactable = false, EntityKind kind = EntityKind::StaticBox) {
        Entity e;
        e.id = next_id++;
        e.name = name;
        e.tag = tag;
        e.kind = kind;
        e.position = pos;
        e.size = size;
        e.color = color;
        e.solid = solid;
        e.climbable = climbable;
        e.interactable = interactable;
        scene.entities.push_back(std::move(e));
    };

    // 1. Piso principal do laboratório (36m x 36m, Y = -0.5..0.0)
    add_box("Ground_Slab", "ground", {0.0f, -0.5f, 0.0f}, {36.0f, 0.5f, 36.0f}, {0.36f, 0.35f, 0.33f});

    // Faixa de asfalto de referência (escala de rua: 6m de largura)
    add_box("Road_Test_Strip", "road", {0.0f, -0.48f, -6.0f}, {32.0f, 0.50f, 5.5f}, {0.19f, 0.20f, 0.22f});

    // 2. Cubo de escala nativo (1m x 1m x 1m) na origem (0, 0, 0)
    add_box("ScaleCube_Native_1m", "reference", {0.0f, 0.0f, 0.0f}, {1.0f, 1.0f, 1.0f}, {0.82f, 0.38f, 0.20f});

    // 3. Modelo GLB real carregado pelo parser C++20 (reference_cube_1m.glb) em (2.2, 0, 0)
    MeshData glb_cube;
    std::string err;
    std::string glb_path = repo_root + "/tests/phase0_smoke/reference_cube_1m.glb";
    if (GlbLoader::load(glb_path, glb_cube, err)) {
        glb_cube.base_color = {0.84f, 0.58f, 0.28f};
        int mesh_idx = static_cast<int>(scene.meshes.size());
        scene.meshes.push_back(std::move(glb_cube));

        Entity e;
        e.id = next_id++;
        e.name = "ScaleCube_GLB_1m";
        e.tag = "glb_asset";
        e.kind = EntityKind::GlbModel;
        e.position = {2.2f, 0.0f, 0.0f};
        e.size = {1.0f, 1.0f, 1.0f};
        e.color = {0.84f, 0.58f, 0.28f};
        e.solid = true;
        e.mesh_index = mesh_idx;
        scene.entities.push_back(std::move(e));
    } else {
        std::cerr << "[CUANDA][WARN] Falha ao carregar GLB de referência: " << err << "\n";
    }

    // 4. Escada de teste (5 degraus de 0.25m -> plataforma elevada a 1.25m)
    for (int i = 0; i < 5; ++i) {
        float step_h = 0.25f * static_cast<float>(i + 1);
        float z_pos = -1.5f - static_cast<float>(i) * 0.55f;
        add_box("Stair_Step_" + std::to_string(i + 1), "stairs",
                {-4.5f, 0.0f, z_pos}, {2.4f, step_h, 0.55f}, {0.62f, 0.58f, 0.52f});
    }
    add_box("Elevated_Deck", "platform", {-4.5f, 0.0f, -6.2f}, {4.6f, 1.25f, 4.4f}, {0.56f, 0.52f, 0.46f});

    // 5. Muro escalável (1.40m de altura — valida mecânica de escalada/mantle!)
    add_box("Climb_Wall_140cm", "climbable", {5.2f, 0.0f, -2.0f}, {3.6f, 1.40f, 0.8f}, {0.72f, 0.34f, 0.22f},
            true, true, false);
    add_box("Climb_Landing_Pad", "platform", {5.2f, 0.0f, -3.6f}, {3.6f, 1.40f, 2.4f}, {0.64f, 0.46f, 0.34f},
            true, true, false);

    // 6. Moldura e Porta Interativa (tecla E abre/fecha com colisão dinâmica)
    add_box("DoorFrame_Left",  "architecture", {0.0f, 0.0f, -9.8f}, {0.35f, 2.6f, 0.4f}, {0.78f, 0.72f, 0.62f});
    add_box("DoorFrame_Right", "architecture", {1.55f, 0.0f, -9.8f}, {0.35f, 2.6f, 0.4f}, {0.78f, 0.72f, 0.62f});
    add_box("DoorFrame_Top",   "architecture", {0.775f, 2.25f, -9.8f}, {1.90f, 0.35f, 0.4f}, {0.78f, 0.72f, 0.62f});
    add_box("Interactive_Door_01", "door", {0.775f, 0.0f, -9.8f}, {1.20f, 2.20f, 0.14f}, {0.42f, 0.24f, 0.14f},
            true, false, true, EntityKind::Door);

    // 7. Marcos arquitetónicos estilo Luanda/Cúanda (colunas de cor ocre/terracota + parede costeira)
    add_box("Beacon_North_Pillar", "landmark", {0.0f, 0.0f, -15.5f}, {1.2f, 5.2f, 1.2f}, {0.86f, 0.64f, 0.32f},
            true, false, false, EntityKind::Landmark);
    add_box("Coastal_Wall_West", "boundary", {-17.5f, 0.0f, 0.0f}, {0.8f, 1.2f, 35.0f}, {0.68f, 0.62f, 0.52f});
    add_box("Coastal_Wall_East", "boundary", { 17.5f, 0.0f, 0.0f}, {0.8f, 1.2f, 35.0f}, {0.68f, 0.62f, 0.52f});

    return scene;
}

} // namespace cuanda
