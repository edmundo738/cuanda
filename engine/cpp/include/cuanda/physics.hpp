#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"
#include <cstdint>
#include <string>

namespace cuanda {

struct PlayerInput {
    float move_forward = 0.0f;  // -1..1 (W/S)
    float move_right   = 0.0f;  // -1..1 (D/A)
    float yaw          = 0.0f;  // radians
    float pitch        = 0.0f;  // radians
    bool sprint        = false;
    bool jump_pressed  = false;
    bool interact      = false;
};

struct PlayerState {
    Vec3 position{0.0f, 0.0f, 6.0f};  // Feet position in meters (Y-up)
    Vec3 velocity{0.0f, 0.0f, 0.0f};
    float yaw = 0.0f;                 // Looking toward -Z when yaw=0
    float pitch = -0.08f;
    float radius = 0.35f;             // Half-width of character collider (0.7m wide)
    float height = 1.75f;             // Human height in meters
    bool grounded = false;
    bool climbing = false;
    uint32_t focused_entity_id = 0;
    std::string focused_label;
    std::string last_event = "Motor Cúanda C++20 iniciado.";

    AABB collider_aabb() const {
        return {
            {position.x - radius, position.y,          position.z - radius},
            {position.x + radius, position.y + height, position.z + radius},
        };
    }

    Vec3 eye_position() const {
        return {position.x, position.y + 1.58f, position.z};
    }

    Vec3 look_dir() const {
        float cp = std::cos(pitch);
        return Vec3{
            std::sin(yaw) * cp,
            std::sin(pitch),
            -std::cos(yaw) * cp,
        }.normalized();
    }
};

class PhysicsWorld {
public:
    static constexpr float kGravity        = -22.0f; // m/s^2
    static constexpr float kWalkSpeed      = 4.6f;   // m/s
    static constexpr float kSprintSpeed    = 7.8f;   // m/s
    static constexpr float kJumpVelocity   = 7.4f;   // m/s
    static constexpr float kStepHeight     = 0.42f;  // auto step-up stairs (m)
    static constexpr float kMaxClimbHeight = 1.65f;  // ledge mantle height (m)
    static constexpr float kInteractRange  = 3.2f;   // interaction raycast range (m)

    void step(PlayerState& player, WorldScene& scene, const PlayerInput& input, float dt);

    // Raycast from player's eyes into scene entities
    bool raycast_interactable(
        const PlayerState& player,
        const WorldScene& scene,
        float max_dist,
        uint32_t& out_entity_id,
        float& out_distance
    ) const;

private:
    bool overlaps_solid(const AABB& box, const WorldScene& scene, const Entity** out_hit = nullptr) const;
    bool try_mantle(PlayerState& player, const WorldScene& scene, const Vec3& wish_dir);
};

} // namespace cuanda
