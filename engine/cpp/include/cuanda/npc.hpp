#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/event_bus.hpp"
#include "cuanda/math.hpp"
#include "cuanda/smart_object.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace cuanda {

enum class NpcState : uint8_t {
    Idle = 0,
    Walking = 1,
    UsingObject = 2,
    Socializing = 3,
    ReactPlayer = 4,
};

enum class NpcTaskKind : uint8_t {
    Patrol = 0,
    SitChair = 1,
    RestBed = 2,
    UseRadioWithCassette = 3,
    UseKeyOnTarget = 4,
    ReadNoteOnChair = 5,
    PatrolWithFlashlight = 6,
    OperateRadio = 7,
    InspectChest = 8,
};

enum class NpcTaskPhase : uint8_t {
    None = 0,
    GoToPickup = 1,
    GoToDestination = 2,
    PerformAction = 3,
    ReturnItem = 4,
};

enum class NpcInterruptPolicy : uint8_t {
    ImmediateInterrupt = 0,   // Patrol, Idle, Socializing, ReactPlayer (no posture lock or held item)
    GracefulExit = 1,         // Seated on chair or lying on bed -> must stand/get up first
    FinishCriticalAction = 2, // Actively operating radio/chest/door (reach_timer active) -> finish critical beat
    PreserveHeldItem = 3,     // Carrying a world prop -> keep coherent hand ownership or navigate to ReturnItem
};

enum class NpcPostureTransition : uint8_t {
    None = 0,
    StandingUp = 1, // Exiting a chair cleanly before walking
    GettingUp = 2,  // Exiting a bed cleanly before walking
};

struct NpcInterruptOutcome {
    bool accepted = false;
    bool deferred = false;
    NpcInterruptPolicy policy = NpcInterruptPolicy::ImmediateInterrupt;
    std::string action_taken;
};

struct NpcNeeds {
    float energy = 85.0f;    // 0 (exhausted) .. 100 (rested)
    float social = 65.0f;    // 0 (lonely)    .. 100 (fulfilled)
    float curiosity = 55.0f; // 0 (bored)     .. 100 (engaged)
    float comfort = 72.0f;   // 0 (stressed)  .. 100 (relaxed; boosted by music/rest)
};

struct NpcPersonality {
    float friendliness = 0.75f;
    float sociability = 0.70f;
    float patience = 0.65f;
    float curiosity_bias = 0.70f;
};

struct NpcAgent {
    uint32_t id = 0;
    std::string actor_id; // stable ID e.g. "npc_mateus"
    std::string name;
    std::string role;
    Vec3 shirt_color{0.78f, 0.44f, 0.24f};
    Vec3 pants_color{0.18f, 0.22f, 0.28f};
    Vec3 skin_color{0.44f, 0.28f, 0.18f};

    Vec3 position{0.0f, 0.0f, 0.0f};
    Vec3 velocity{0.0f, 0.0f, 0.0f};
    float yaw = 0.0f;
    float angular_vel = 0.0f;      // rad/s turning rate (drives procedural banking/lean)
    float accel_fwd = 0.0f;        // m/s^2 forward accel/decel (drives inertia pitch lean)
    float ground_slope = 0.0f;     // local terrain slope dy/ds (drives ramp/stair gait)
    float radius = 0.32f;
    float walk_speed = 1.65f;
    float max_catchup_speed = 3.55f; // Authoritative upper bound for adaptive catch-up (walk_speed * 2.15)
    float walk_phase = 0.0f;

    NpcState state = NpcState::Idle;
    NpcNeeds needs;
    NpcPersonality personality;
    std::string mood = "Contente";

    // Multi-step interconnected world task state
    NpcTaskKind task_kind = NpcTaskKind::Patrol;
    NpcTaskPhase task_phase = NpcTaskPhase::None;
    std::string task_label = "A explorar o pátio";
    std::string pickup_entity_id;       // Prop to collect (e.g. "nsambo_cassette")
    std::string held_entity_id;         // Currently carried in right hand
    std::string dest_entity_id;         // Destination world object (e.g. "radio_01", "chair_01")
    std::string last_visited_object_id; // Memory to avoid repeating same object back-to-back

    float state_timer = 0.0f;
    float social_cooldown = 0.0f;
    float player_greet_cooldown = 0.0f; // Prevents stop-go-stop loops when player stands nearby!
    float wave_timer = 0.0f;            // Upper-body friendly wave (works while walking too!)
    float reach_timer = 0.0f;           // Drives right-arm reach animation when interacting
    float radio_reaction_cd = 0.0f;
    uint32_t target_entity_id = 0;
    std::string reserved_object_id;
    uint32_t social_partner_id = 0;
    bool seated = false;
    bool lying = false;

    // Formal activity interruption & graceful posture transition state (Phase 2 Stage 1)
    NpcPostureTransition posture_transition = NpcPostureTransition::None;
    float posture_transition_timer = 0.0f;
    float posture_transition_duration = 0.0f;
    Vec3 posture_exit_target{0.0f, 0.0f, 0.0f};
    bool pending_interrupt = false;
    bool pending_return_item = false;
    std::string pending_interrupt_reason;

    // Stuck detection & recovery (BUG-006)
    Vec3 stuck_anchor{0.0f, 0.0f, 0.0f};
    float stuck_timer = 0.0f;
    uint32_t stuck_recoveries = 0;

    std::string speech_line;
    std::string last_decision_reason;

    std::vector<Vec3> path;
    Vec3 route_origin{0.0f, 0.0f, 0.0f};
    size_t path_index = 0;
    uint32_t route_id = 0;
    float route_total_length = 0.0f;
    float route_progress = 0.0f;
    uint32_t decision_counter = 0;
};

// 2D Navigation Grid + A* Pathfinder + Line-of-Sight Smoothing (0.5m cells covering Test Grounds)
class NavGrid2D {
public:
    static constexpr float kMinX = -19.5f;
    static constexpr float kMinZ = -19.5f;
    static constexpr float kCellSize = 0.5f;
    static constexpr int kCols = 78;
    static constexpr int kRows = 78;

    void rebuild_from_scene(const WorldScene& scene, float agent_radius = 0.36f);
    bool is_walkable(int gx, int gz) const;
    bool world_to_cell(float wx, float wz, int& out_gx, int& out_gz) const;
    Vec3 cell_to_world(int gx, int gz) const;
    bool has_line_of_sight(const Vec3& a, const Vec3& b) const;

    bool find_path(const Vec3& start, const Vec3& goal, std::vector<Vec3>& out_waypoints) const;

private:
    std::vector<uint8_t> blocked_;
};

// Authoritative C++20 Living NPC System (decoupled from physics.hpp!)
// Features: Utility AI + World Senses + Real Item Collect/Carry/Use/Return Chains +
// Atomic SmartObject reservations + Smooth Pathing + Stair/Ramp Elevation + Pairwise Separation
class NpcSystem {
public:
    void init_test_grounds_npcs(const WorldScene& scene, SmartObjectRegistry* slots = nullptr);
    void step(
        WorldScene& scene,
        const Vec3& player_pos,
        float dt,
        SmartObjectRegistry* slots = nullptr,
        EventBus* bus = nullptr,
        double sim_time = 0.0
    );

    const std::vector<NpcAgent>& agents() const { return agents_; }
    std::vector<NpcAgent>& agents_mut() { return agents_; }
    const NavGrid2D& nav_grid() const { return nav_; }

    bool talk_to_npc(
        uint32_t npc_id,
        const Vec3& player_pos,
        std::string& out_reply,
        EventBus* bus = nullptr,
        double sim_time = 0.0
    );

    static NpcInterruptPolicy classify_interrupt_policy(const NpcAgent& npc);

    NpcInterruptOutcome request_activity_interrupt(
        uint32_t npc_id,
        const std::string& reason,
        WorldScene& scene,
        SmartObjectRegistry* slots = nullptr,
        EventBus* bus = nullptr,
        double sim_time = 0.0,
        bool require_return_item = false
    );

    // Notify NPCs that another actor (e.g. player_001) claimed/picked up a world entity.
    // Immediately cancels any pending GoToPickup targeting that item so NPCs never steal/teleport it!
    void on_item_claimed_by_actor(
        const std::string& entity_id,
        const std::string& actor_id,
        WorldScene& scene,
        SmartObjectRegistry* slots = nullptr,
        EventBus* bus = nullptr,
        double sim_time = 0.0
    );

private:
    NavGrid2D nav_;
    std::vector<NpcAgent> agents_;

    void assign_path(NpcAgent& npc, std::vector<Vec3> waypoints);
    void clear_path(NpcAgent& npc);
    void update_route_progress(NpcAgent& npc) const;
    void begin_graceful_posture_exit(NpcAgent& npc, WorldScene& scene, EventBus* bus, double sim_time);
    bool step_posture_transition(NpcAgent& npc, WorldScene& scene, SmartObjectRegistry* slots, EventBus* bus, double sim_time, float dt);
    void dispatch_return_item_task(NpcAgent& npc, WorldScene& scene);

    Vec3 compute_approach_point(const Entity& target, const Vec3& from_pos) const;
    Vec3 compute_hand_position(const NpcAgent& npc) const;
    void sync_held_item_position(const NpcAgent& npc, WorldScene& scene) const;
    void return_held_item_home(NpcAgent& npc, WorldScene& scene, EventBus* bus, double sim_time);
    void update_mood(NpcAgent& npc, const WorldScene& scene) const;
    void choose_next_goal(
        NpcAgent& npc,
        WorldScene& scene,
        SmartObjectRegistry* slots,
        EventBus* bus,
        double sim_time
    );
    void on_arrived_at_waypoint(
        NpcAgent& npc,
        WorldScene& scene,
        SmartObjectRegistry* slots,
        EventBus* bus,
        double sim_time
    );
    void resolve_solid_collisions(NpcAgent& npc, const WorldScene& scene);
    void resolve_ground_elevation(NpcAgent& npc, const WorldScene& scene, float dt);
};

} // namespace cuanda
