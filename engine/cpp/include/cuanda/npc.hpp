#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/math.hpp"
#include "cuanda/physics.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace cuanda {

enum class NpcState : uint8_t {
    Idle          = 0,
    Walking       = 1,
    UsingObject   = 2,
    Socializing   = 3,
    ReactPlayer   = 4,
};

struct NpcAgent {
    uint32_t id = 0;
    std::string name;
    std::string role;
    Vec3 shirt_color{0.25f, 0.55f, 0.78f};
    Vec3 pants_color{0.18f, 0.20f, 0.26f};
    Vec3 skin_color{0.46f, 0.30f, 0.20f};

    Vec3 position{0.0f, 0.0f, 0.0f};
    Vec3 velocity{0.0f, 0.0f, 0.0f};
    float yaw = 0.0f;
    float radius = 0.34f;
    float walk_speed = 1.65f;
    float walk_phase = 0.0f;

    NpcState state = NpcState::Idle;
    float state_timer = 1.0f;
    float social_cooldown = 0.0f;
    bool seated = false;
    uint32_t target_entity_id = 0;
    uint32_t social_partner_id = 0;
    std::string speech_line;
    std::vector<Vec3> path;
    size_t path_index = 0;
    uint32_t decision_counter = 0;
};

// 2D Navigation Grid + A* Pathfinder built directly from WorldScene solid colliders
class NavGrid2D {
public:
    static constexpr float kCellSize = 0.5f;
    static constexpr float kMinX = -19.0f;
    static constexpr float kMinZ = -19.0f;
    static constexpr int kCols = 76; // 38m / 0.5m
    static constexpr int kRows = 76;

    void rebuild_from_scene(const WorldScene& scene, float agent_radius = 0.38f);
    bool is_walkable(int gx, int gz) const;
    bool world_to_cell(float wx, float wz, int& out_gx, int& out_gz) const;
    Vec3 cell_to_world(int gx, int gz) const;

    // Deterministic A* shortest path avoiding all walls, furniture, and closed doors
    bool find_path(const Vec3& start, const Vec3& goal, std::vector<Vec3>& out_waypoints) const;

private:
    std::vector<uint8_t> blocked_;
};

// Scalable NPC Simulation & Interaction Manager
class NpcSystem {
public:
    void init_test_grounds_npcs(const WorldScene& scene);
    void rebuild_nav(const WorldScene& scene);
    void step(WorldScene& scene, const PlayerState& player, float dt);

    const std::vector<NpcAgent>& agents() const { return agents_; }
    std::vector<NpcAgent>& agents_mut() { return agents_; }
    const NavGrid2D& nav_grid() const { return nav_; }

    // Trigger direct player conversation with closest NPC
    bool talk_to_npc(uint32_t npc_id, const PlayerState& player, std::string& out_reply);

private:
    NavGrid2D nav_;
    std::vector<NpcAgent> agents_;
    uint32_t rng_state_ = 0xC0A4DA01u;

    uint32_t next_rand();
    void choose_next_goal(NpcAgent& npc, const WorldScene& scene);
    void apply_local_avoidance(NpcAgent& npc, const WorldScene& scene, const PlayerState& player, Vec3& desired_vel);
};

} // namespace cuanda
