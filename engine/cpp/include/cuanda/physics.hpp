#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"
#include <cstdint>
#include <string>

namespace cuanda {

class SmartObjectRegistry;
class EventBus;

struct PlayerInput {
    float move_forward = 0.0f; // [-1, 1]
    float move_right = 0.0f;   // [-1, 1]
    float yaw = 0.0f;          // radians
    float pitch = 0.0f;        // radians
    bool sprint = false;
    bool jump_pressed = false;
    bool interact = false;
};

enum class PlayerPosture : uint8_t {
    Standing = 0,
    Sitting  = 1,
    Lying    = 2,
    Mantling = 3,
};

struct PlayerState {
    Vec3 position{0.0f, 0.0f, 8.8f}; // Feet position (bottom center)
    Vec3 velocity{0.0f, 0.0f, 0.0f};
    float yaw = 0.0f;
    float pitch = -0.06f;
    float radius = 0.34f;
    float height = 1.76f;
    float eye_height = 1.62f;
    bool grounded = false;
    bool climbing = false;
    PlayerPosture posture = PlayerPosture::Standing;
    uint32_t active_furniture_id = 0;
    Vec3 exit_stand_pos{0.0f, 0.0f, 8.8f};

    float coyote_timer = 0.0f;
    float jump_buffer_timer = 0.0f;
    float mantle_timer = 0.0f;
    Vec3 mantle_start{0.0f, 0.0f, 0.0f};
    Vec3 mantle_end{0.0f, 0.0f, 0.0f};
    float step_smooth_offset = 0.0f;

    uint32_t focused_entity_id = 0;
    std::string focused_label;
    std::string last_event = "Cúanda Engine pronta.";

    Vec3 eye_position() const {
        float eh = eye_height;
        if (posture == PlayerPosture::Sitting) eh = 1.18f;
        else if (posture == PlayerPosture::Lying) eh = 0.90f;
        return {position.x, position.y + eh + step_smooth_offset, position.z};
    }

    Vec3 look_dir() const {
        float cp = std::cos(pitch);
        return Vec3{std::sin(yaw) * cp, std::sin(pitch), -std::cos(yaw) * cp}.normalized();
    }
};

// Authoritative Physics & Collision Engine (pure movement/collision/raycast; interactions delegated to InteractionSystem).
class PhysicsWorld {
public:
    static constexpr float kGravity = -22.0f;
    static constexpr float kWalkSpeed = 4.6f;
    static constexpr float kSprintSpeed = 7.4f;
    static constexpr float kGroundAccel = 38.0f;
    static constexpr float kAirAccel = 11.0f;
    static constexpr float kGroundFriction = 12.5f;
    static constexpr float kJumpVelocity = 7.9f;
    static constexpr float kStepHeight = 0.42f;
    static constexpr float kMaxClimbHeight = 1.65f;
    static constexpr float kInteractRange = 3.0f;
    static constexpr float kCoyoteTime = 0.12f;
    static constexpr float kJumpBufferTime = 0.12f;
    static constexpr float kMantleDuration = 0.24f;
    static constexpr float kSkinWidth = 0.002f;
    static constexpr float kVertInset = 0.008f;

    void step(
        PlayerState& player,
        WorldScene& scene,
        const PlayerInput& input,
        float dt,
        SmartObjectRegistry* slots = nullptr,
        EventBus* bus = nullptr,
        double sim_time = 0.0,
        int64_t* out_bonus_kz = nullptr
    );

    bool raycast_interactable(
        const PlayerState& player,
        const WorldScene& scene,
        float max_dist,
        uint32_t& out_entity_id,
        float& out_distance
    ) const;

    static bool strict_aabb_overlap(const AABB& a, const AABB& b);
    bool is_solid_blocking(const Entity& e) const;
    bool overlaps_solid(const AABB& box, const WorldScene& scene, const Entity** out_hit = nullptr) const;
    void depenetrate_horizontal(PlayerState& player, const WorldScene& scene);

private:
    void resolve_horizontal_axis(PlayerState& player, const WorldScene& scene, float delta, bool is_x);
    bool try_start_mantle(PlayerState& player, const WorldScene& scene, const Vec3& wish_dir);
};

} // namespace cuanda
