#pragma once

#include "cuanda/glb_loader.hpp"
#include "cuanda/math.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace cuanda {

enum class EntityKind : uint8_t {
    StaticBox = 0,
    GlbModel  = 1,
    Door      = 2,
    Landmark  = 3,
};

struct Entity {
    uint32_t id = 0;
    std::string name;
    std::string tag;
    std::string material = "concrete"; // asphalt, concrete, terracotta, wood, sandstone, glb_checker, plaster
    EntityKind kind = EntityKind::StaticBox;
    Vec3 position{0.0f, 0.0f, 0.0f};   // Center-X, Base-Y, Center-Z (meters)
    Vec3 size{1.0f, 1.0f, 1.0f};       // Extents in meters
    Vec3 color{1.0f, 1.0f, 1.0f};      // Tint multiplier over texture
    bool solid = true;
    bool climbable = false;
    bool interactable = false;
    bool state_open = false;
    float door_angle = 0.0f;           // Smooth hinge rotation (0..1.6 rad)
    int mesh_index = -1;               // Index into WorldScene::meshes for GlbModel
    std::string glb_rel_path;

    AABB world_aabb() const {
        Vec3 half{size.x * 0.5f, 0.0f, size.z * 0.5f};
        return {
            {position.x - half.x, position.y,          position.z - half.z},
            {position.x + half.x, position.y + size.y, position.z + half.z},
        };
    }
};

struct WorldScene {
    std::string name = "Cuanda Test Grounds";
    std::string source_file;
    Vec3 spawn_pos{0.0f, 0.0f, 7.5f};
    float spawn_yaw = 0.0f;
    std::vector<Entity> entities;
    std::vector<MeshData> meshes;

    Entity* find_by_id(uint32_t id) {
        for (auto& e : entities) {
            if (e.id == id) return &e;
        }
        return nullptr;
    }

    static WorldScene build_phase0_test_grounds(const std::string& repo_root);
};

} // namespace cuanda
