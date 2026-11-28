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
    EntityKind kind = EntityKind::StaticBox;
    Vec3 position{0.0f, 0.0f, 0.0f};
    Vec3 size{1.0f, 1.0f, 1.0f};       // Extents in meters for StaticBox / Door
    Vec3 color{0.7f, 0.7f, 0.7f};
    bool solid = true;
    bool climbable = false;
    bool interactable = false;
    bool state_open = false;            // For interactive doors
    int mesh_index = -1;                // Index into WorldScene::meshes for GlbModel

    AABB world_aabb() const {
        // Position is center-X, base-Y, center-Z for intuitive handcrafted placement!
        Vec3 half{size.x * 0.5f, 0.0f, size.z * 0.5f};
        return {
            {position.x - half.x, position.y,          position.z - half.z},
            {position.x + half.x, position.y + size.y, position.z + half.z},
        };
    }
};

struct WorldScene {
    std::string name = "Cuanda Test Grounds";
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
