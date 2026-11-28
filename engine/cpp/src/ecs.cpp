#include "cuanda/ecs.hpp"
#include "cuanda/scene_io.hpp"

#include <iostream>

namespace cuanda {

WorldScene WorldScene::build_phase0_test_grounds(const std::string& repo_root) {
    WorldScene scene;
    std::string err;
    std::string json_path = repo_root + "/world/test_world/Test_Grounds.cuanda.json";
    if (SceneIO::load_from_file(json_path, repo_root, scene, err)) {
        return scene;
    }

    std::cerr << "[CUANDA][WARN] Falha ao carregar cena declarativa (" << err
              << "); a usar cena mínima de emergência.\n";
    scene.name = "Cuanda Emergency Fallback";
    Entity ground;
    ground.id = 1;
    ground.name = "Ground_Slab";
    ground.tag = "ground";
    ground.material = "concrete";
    ground.position = {0.0f, -0.5f, 0.0f};
    ground.size = {40.0f, 0.5f, 40.0f};
    ground.color = {0.9f, 0.9f, 0.9f};
    scene.entities.push_back(ground);
    return scene;
}

} // namespace cuanda
