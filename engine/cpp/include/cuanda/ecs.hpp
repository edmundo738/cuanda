#pragma once

#include "cuanda/glb_loader.hpp"
#include "cuanda/math.hpp"
#include <cmath>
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
    std::string entity_id;             // Stable unique identifier (e.g. "chair_01")
    std::string name;
    std::string tag;
    std::string material = "concrete";
    EntityKind kind = EntityKind::StaticBox;
    Vec3 position{0.0f, 0.0f, 0.0f};   // Bottom-center in world space (meters, Y-up)
    Vec3 size{1.0f, 1.0f, 1.0f};
    Vec3 color{1.0f, 1.0f, 1.0f};
    float rotation_y = 0.0f;           // Radians around Y-up
    float glb_scale = 1.0f;
    int ramp_dir = 0;                  // 0:-Z, 1:+Z, 2:+X, 3:-X (direction of ascent)
    bool solid = true;
    bool climbable = false;
    bool interactable = false;
    bool state_open = false;           // Door open, Chest open, Radio ON, Pickup inspected
    bool looted = false;               // One-time reward tracking (e.g. Chest_01)
    float anim_angle = 0.0f;           // Smooth hinge animation (radians)
    int mesh_index = -1;               // Index into WorldScene::meshes
    std::string glb_rel_path;
    std::string interact_text;
    Vec3 home_position{0.0f, 0.0f, 0.0f}; // Resting placement spot for collectible props
    std::string carrier_actor_id;         // Empty when resting in world; e.g. "npc_mateus" when carried

    // Exact world-space AABB accounting for rotation_y (resolves BUG-003!)
    AABB world_aabb() const {
        float hx = size.x * 0.5f;
        float hz = size.z * 0.5f;
        float rx = hx;
        float rz = hz;
        if (std::fabs(rotation_y) > 1e-4f) {
            float c = std::fabs(std::cos(rotation_y));
            float s = std::fabs(std::sin(rotation_y));
            rx = hx * c + hz * s;
            rz = hx * s + hz * c;
        }
        return {
            {position.x - rx, position.y, position.z - rz},
            {position.x + rx, position.y + size.y, position.z + rz},
        };
    }

    // Continuous sloped surface height at world (wx, wz) for EntityKind::Ramp
    float ramp_height_at(float wx, float wz) const {
        AABB b = world_aabb();
        float t = 0.0f;
        if (ramp_dir == 0) { // ascends toward -Z
            t = (b.max.z - wz) / std::max(0.001f, b.max.z - b.min.z);
        } else if (ramp_dir == 1) { // ascends toward +Z
            t = (wz - b.min.z) / std::max(0.001f, b.max.z - b.min.z);
        } else if (ramp_dir == 2) { // ascends toward +X
            t = (wx - b.min.x) / std::max(0.001f, b.max.x - b.min.x);
        } else { // ascends toward -X
            t = (b.max.x - wx) / std::max(0.001f, b.max.x - b.min.x);
        }
        return b.min.y + clampf(t, 0.0f, 1.0f) * size.y;
    }
};

struct WorldScene {
    std::string name = "Cuanda Test Grounds";
    std::string source_file;
    Vec3 spawn_pos{0.0f, 0.0f, 8.8f};
    float spawn_yaw = 0.0f;
    std::vector<Entity> entities;
    std::vector<MeshData> meshes;

    Entity* find_by_id(uint32_t id);
    const Entity* find_by_id(uint32_t id) const;
    Entity* find_by_entity_id(const std::string& eid);
    const Entity* find_by_entity_id(const std::string& eid) const;

    static std::string slugify_id(const std::string& name);
    // Implemented in scene_io.cpp so ecs has ZERO dependency on scene_io (resolves BUG-007!)
    static WorldScene build_phase0_test_grounds(const std::string& repo_root);
};

} // namespace cuanda
