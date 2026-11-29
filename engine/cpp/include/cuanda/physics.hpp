#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"
#include <cstdint>
#include <string>

namespace cuanda {

enum class PlayerPosture : uint8_t {
    Standing = 0,
    Sitting  = 1,
    Lying    = 2,
    Mantling = 3,
};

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
    PlayerPosture posture = PlayerPosture::Standing;
    uint32_t active_furniture_id = 0;
    Vec3 exit_stand_pos{0.0f, 0.0f, 7.5f};

    // AAA feel timers & smoothing
    float coyote_timer = 0.0f;
    float jump_buffer_timer = 0.0f;
    float step_smooth_offset = 0.0f;
    float mantle_timer = 0.0f;
    Vec3 mantle_start{0.0f, 0.0f, 0.0f};
    Vec3 mantle_end{0.0f, 0.0f, 0.0f};

    uint32_t focused_entity_id = 0;
    std::string focused_label;
    std::string last_event = "Cúanda Engine v0.3 pronta.";

    AABB collider_aabb() const {
        return {
            {position.x - radius, position.y,          position.z - radius},
            {position.x + radius, position.y + height, position.z + radius},
        };
    }

    float current_eye_height() const {
        if (posture == PlayerPosture::Sitting) return 1.15f;
        if (posture == PlayerPosture::Lying)   return 0.72f;
        return 1.58f;
    }

    Vec3 eye_position() const {
        return {position.x, position.y + current_eye_height() + step_smooth_offset, position.z};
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
    static constexpr float kGravity          = -24.0f;
    static constexpr float kWalkSpeed        = 4.8f;
    static constexpr float kSprintSpeed      = 8.0f;
    static constexpr float kGroundAccel      = 52.0f;
    static constexpr float kGroundFriction   = 12.0f;
    static constexpr float kAirAccel         = 14.0f;
    static constexpr float kJumpVelocity     = 7.8f;
    static constexpr float kCoyoteTime       = 0.12f;
    static constexpr float kJumpBufferTime   = 0.14f;
    static constexpr float kStepHeight       = 0.42f;
    static constexpr float kMaxClimbHeight   = 1.65f;
    static constexpr float kMantleDuration   = 0.24f;
    static constexpr float kInteractRange    = 3.4f;
    static constexpr float kSkinWidth        = 0.002f; // Prevents wall-touch aliasing
    static constexpr float kVertInset        = 0.008f; // Vertical sweep inset so side walls never block jumps

    void step(PlayerState& player, WorldScene& scene, const PlayerInput& input, float dt);

    bool raycast_interactable(
        const PlayerState& player,
        const WorldScene& scene,
        float max_dist,
        uint32_t& out_entity_id,
        float& out_distance
    ) const;

private:
    static bool strict_aabb_overlap(const AABB& a, const AABB& b);
    bool is_solid_blocking(const Entity& e) const;
    bool overlaps_solid(const AABB& box, const WorldScene& scene, const Entity** out_hit = nullptr) const;
    void depenetrate_horizontal(PlayerState& player, const WorldScene& scene);
    void resolve_horizontal_axis(PlayerState& player, const WorldScene& scene, float delta, bool is_x);
    bool try_start_mantle(PlayerState& player, const WorldScene& scene, const Vec3& wish_dir);
    void handle_interaction(PlayerState& player, WorldScene& scene, Entity& target);
};

} // namespace cuanda
