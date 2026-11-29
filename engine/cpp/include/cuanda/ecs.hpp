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
    Ramp      = 4,
    Table     = 5,
    Chair     = 6,
    Bed       = 7,
    Chest     = 8,
    Radio     = 9,
    Pickup    = 10,
};

struct Entity {
    uint32_t id = 0;
    std::string name;
    std::string tag;
    std::string material = "concrete";
    EntityKind kind = EntityKind::StaticBox;
    Vec3 position{0.0f, 0.0f, 0.0f};   // Center-X, Base-Y, Center-Z (meters)
    Vec3 size{1.0f, 1.0f, 1.0f};       // Extents in meters
    Vec3 color{1.0f, 1.0f, 1.0f};      // Tint multiplier over texture
    float rotation_y = 0.0f;           // Facing yaw in radians (chairs, beds, radios, GLBs)
    float glb_scale = 1.0f;            // Uniform scale for GLB models
    int ramp_dir = 0;                  // 0:-Z, 1:+Z, 2:+X, 3:-X (direction of ascent)
    bool solid = true;
    bool climbable = false;
    bool interactable = false;
    bool state_open = false;           // Door open, Chest open, Radio ON, Pickup collected/lit
    float anim_angle = 0.0f;           // Smooth hinge angle (door or chest lid)
    int mesh_index = -1;               // Index into WorldScene::meshes
    std::string glb_rel_path;
    std::string interact_text;         // Optional note/feedback message

    AABB world_aabb() const {
        Vec3 half{size.x * 0.5f, 0.0f, size.z * 0.5f};
        return {
            {position.x - half.x, position.y,          position.z - half.z},
            {position.x + half.x, position.y + size.y, position.z + half.z},
        };
    }

    // Evaluates sloped surface height at world (wx, wz) for EntityKind::Ramp
    float ramp_height_at(float wx, float wz) const {
        AABB b = world_aabb();
        float t = 0.0f;
        if (ramp_dir == 0) { // ascends toward -Z
            t = (b.max.z - wz) / std::max(0.01f, size.z);
        } else if (ramp_dir == 1) { // ascends toward +Z
            t = (wz - b.min.z) / std::max(0.01f, size.z);
        } else if (ramp_dir == 2) { // ascends toward +X
            t = (wx - b.min.x) / std::max(0.01f, size.x);
        } else { // ascends toward -X
            t = (b.max.x - wx) / std::max(0.01f, size.x);
        }
        return b.min.y + clampf(t, 0.0f, 1.0f) * size.y;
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

    const Entity* find_by_id(uint32_t id) const {
        for (const auto& e : entities) {
            if (e.id == id) return &e;
        }
        return nullptr;
    }

    static WorldScene build_phase0_test_grounds(const std::string& repo_root);
};

} // namespace cuanda
