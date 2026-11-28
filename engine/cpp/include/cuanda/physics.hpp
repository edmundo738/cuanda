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
    Vec3 position{0.0f, 0.0f, 7.5f};  // Feet position in meters (Y-up)
    Vec3 velocity{0.0f, 0.0f, 0.0f};
    float yaw = 0.0f;
    float pitch = -0.06f;
    float radius = 0.35f;             // 0.70m shoulder width
    float height = 1.75f;             // Human height in meters
    bool grounded = false;
    bool climbing = false;

    // AAA feel timers & smoothing
    float coyote_timer = 0.0f;        // Grace window after leaving ledge
    float jump_buffer_timer = 0.0f;   // Buffered jump press before landing
    float step_smooth_offset = 0.0f;  // Visual Y damping when stepping up stairs
    float mantle_timer = 0.0f;        // Smooth vault/climb interpolation timer
    Vec3 mantle_start{0.0f, 0.0f, 0.0f};
    Vec3 mantle_end{0.0f, 0.0f, 0.0f};

    uint32_t focused_entity_id = 0;
    std::string focused_label;
    std::string last_event = "Cúanda Engine v0.2 (AI-Native Core) pronta.";

    AABB collider_aabb() const {
        return {
            {position.x - radius, position.y,          position.z - radius},
            {position.x + radius, position.y + height, position.z + radius},
        };
    }

    Vec3 eye_position() const {
        return {position.x, position.y + 1.58f + step_smooth_offset, position.z};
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
    static constexpr float kGravity          = -24.0f; // Crisp AAA gravity (m/s^2)
    static constexpr float kWalkSpeed        = 4.8f;   // m/s
    static constexpr float kSprintSpeed      = 8.0f;   // m/s
    static constexpr float kGroundAccel      = 52.0f;  // Smooth responsive acceleration
    static constexpr float kGroundFriction   = 12.0f;  // Crisp stop without icy slide
    static constexpr float kAirAccel         = 14.0f;  // Subtle mid-air adjustment
    static constexpr float kJumpVelocity     = 7.8f;   // ~1.26m jump apex
    static constexpr float kCoyoteTime       = 0.12f;  // 120 ms coyote window
    static constexpr float kJumpBufferTime   = 0.14f;  // 140 ms pre-land jump buffer
    static constexpr float kStepHeight       = 0.42f;  // Max stair riser height (m)
    static constexpr float kMaxClimbHeight   = 1.65f;  // Max ledge mantle height (m)
    static constexpr float kMantleDuration   = 0.24f;  // Smooth vault duration (s)
    static constexpr float kInteractRange    = 3.4f;   // Raycast interaction range (m)

    void step(PlayerState& player, WorldScene& scene, const PlayerInput& input, float dt);

    bool raycast_interactable(
        const PlayerState& player,
        const WorldScene& scene,
        float max_dist,
        uint32_t& out_entity_id,
        float& out_distance
    ) const;

private:
    bool overlaps_solid(const AABB& box, const WorldScene& scene, const Entity** out_hit = nullptr) const;
    bool try_start_mantle(PlayerState& player, const WorldScene& scene, const Vec3& wish_dir);
};

} // namespace cuanda
