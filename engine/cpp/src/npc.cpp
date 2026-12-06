#include "cuanda/npc.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <utility>

namespace cuanda {

// ---------------------------------------------------------------------------
// NavGrid2D — 2D A* Pathfinder with Line-of-Sight Path Smoothing
// ---------------------------------------------------------------------------
void NavGrid2D::rebuild_from_scene(const WorldScene& scene, float agent_radius) {
    blocked_.assign(static_cast<size_t>(kCols * kRows), 0u);

    for (int gz = 0; gz < kRows; ++gz) {
        for (int gx = 0; gx < kCols; ++gx) {
            if (gx <= 1 || gx >= kCols - 2 || gz <= 1 || gz >= kRows - 2) {
                blocked_[static_cast<size_t>(gz * kCols + gx)] = 1u;
                continue;
            }
            Vec3 c = cell_to_world(gx, gz);
            for (const auto& e : scene.entities) {
                if (!e.solid) continue;
                // Walkable floors, ramps, stairs, elevated decks & open doors do NOT block navigation
                if (e.tag == "ground" || e.tag == "road" || e.tag == "sidewalk" ||
                    e.tag == "stairs" || e.tag == "stairs_top" || e.tag == "ramp") continue;
                if (e.kind == EntityKind::Ramp) continue;
                if (e.kind == EntityKind::Door && e.state_open) continue;

                AABB b = e.world_aabb();
                if (b.max.y <= 0.16f || b.min.y >= 1.85f) continue;

                if (c.x + agent_radius > b.min.x && c.x - agent_radius < b.max.x &&
                    c.z + agent_radius > b.min.z && c.z - agent_radius < b.max.z) {
                    blocked_[static_cast<size_t>(gz * kCols + gx)] = 1u;
                    break;
                }
            }
        }
    }
}

bool NavGrid2D::is_walkable(int gx, int gz) const {
    if (gx < 0 || gx >= kCols || gz < 0 || gz >= kRows) return false;
    return blocked_[static_cast<size_t>(gz * kCols + gx)] == 0u;
}

bool NavGrid2D::world_to_cell(float wx, float wz, int& out_gx, int& out_gz) const {
    out_gx = static_cast<int>(std::floor((wx - kMinX) / kCellSize));
    out_gz = static_cast<int>(std::floor((wz - kMinZ) / kCellSize));
    return out_gx >= 0 && out_gx < kCols && out_gz >= 0 && out_gz < kRows;
}

Vec3 NavGrid2D::cell_to_world(int gx, int gz) const {
    return {
        kMinX + (static_cast<float>(gx) + 0.5f) * kCellSize,
        0.0f,
        kMinZ + (static_cast<float>(gz) + 0.5f) * kCellSize,
    };
}

bool NavGrid2D::has_line_of_sight(const Vec3& a, const Vec3& b) const {
    const float dx = b.x - a.x;
    const float dz = b.z - a.z;
    const float dist = std::sqrt(dx * dx + dz * dz);
    const int steps = std::max(2, static_cast<int>(std::ceil(dist / (kCellSize * 0.45f))));
    for (int i = 1; i < steps; ++i) {
        const float t = static_cast<float>(i) / static_cast<float>(steps);
        int gx = 0, gz = 0;
        if (!world_to_cell(a.x + dx * t, a.z + dz * t, gx, gz) || !is_walkable(gx, gz)) {
            return false;
        }
    }
    return true;
}

bool NavGrid2D::find_path(const Vec3& start, const Vec3& goal, std::vector<Vec3>& out_waypoints) const {
    out_waypoints.clear();
    if (blocked_.empty()) return false;

    int sx = 0, sz = 0, gx = 0, gz = 0;
    if (!world_to_cell(start.x, start.z, sx, sz)) return false;
    if (!world_to_cell(goal.x, goal.z, gx, gz)) return false;

    auto snap_to_free = [&](int& cx, int& cz) {
        if (is_walkable(cx, cz)) return true;
        for (int r = 1; r <= 7; ++r) {
            for (int dz = -r; dz <= r; ++dz) {
                for (int dx = -r; dx <= r; ++dx) {
                    if (is_walkable(cx + dx, cz + dz)) {
                        cx += dx;
                        cz += dz;
                        return true;
                    }
                }
            }
        }
        return false;
    };
    if (!snap_to_free(sx, sz) || !snap_to_free(gx, gz)) return false;

    const int total = kCols * kRows;
    std::vector<float> g_score(static_cast<size_t>(total), 1e9f);
    std::vector<int> came_from(static_cast<size_t>(total), -1);
    std::vector<uint8_t> closed(static_cast<size_t>(total), 0u);

    auto idx = [](int x, int z) { return z * kCols + x; };
    auto heur = [](int x0, int z0, int x1, int z1) {
        float dx = static_cast<float>(x1 - x0);
        float dz = static_cast<float>(z1 - z0);
        return std::sqrt(dx * dx + dz * dz);
    };

    using PQItem = std::pair<float, int>;
    std::priority_queue<PQItem, std::vector<PQItem>, std::greater<PQItem>> open;

    int start_id = idx(sx, sz);
    int goal_id = idx(gx, gz);
    g_score[static_cast<size_t>(start_id)] = 0.0f;
    open.push({heur(sx, sz, gx, gz), start_id});

    static constexpr int kDirs[8][2] = {
        {1, 0}, {-1, 0}, {0, 1}, {0, -1},
        {1, 1}, {1, -1}, {-1, 1}, {-1, -1}
    };
    static constexpr float kCost[8] = {
        1.0f, 1.0f, 1.0f, 1.0f,
        1.4142135f, 1.4142135f, 1.4142135f, 1.4142135f
    };

    bool found = false;
    while (!open.empty()) {
        int cur = open.top().second;
        open.pop();
        if (closed[static_cast<size_t>(cur)]) continue;
        closed[static_cast<size_t>(cur)] = 1u;

        if (cur == goal_id) {
            found = true;
            break;
        }

        int cx = cur % kCols;
        int cz = cur / kCols;
        for (int d = 0; d < 8; ++d) {
            int nx = cx + kDirs[d][0];
            int nz = cz + kDirs[d][1];
            if (!is_walkable(nx, nz)) continue;
            if (d >= 4 && (!is_walkable(cx + kDirs[d][0], cz) || !is_walkable(cx, cz + kDirs[d][1]))) {
                continue;
            }
            int nid = idx(nx, nz);
            if (closed[static_cast<size_t>(nid)]) continue;
            float ng = g_score[static_cast<size_t>(cur)] + kCost[d];
            if (ng < g_score[static_cast<size_t>(nid)]) {
                g_score[static_cast<size_t>(nid)] = ng;
                came_from[static_cast<size_t>(nid)] = cur;
                open.push({ng + heur(nx, nz, gx, gz), nid});
            }
        }
    }

    if (!found) return false;

    std::vector<Vec3> raw;
    int cur = goal_id;
    while (cur != -1 && cur != start_id) {
        raw.push_back(cell_to_world(cur % kCols, cur / kCols));
        cur = came_from[static_cast<size_t>(cur)];
    }
    std::reverse(raw.begin(), raw.end());
    if (raw.empty()) {
        out_waypoints.push_back(goal);
        return true;
    }

    // String-pulling / Line-of-sight smoothing for natural, non-robotic walking paths!
    Vec3 anchor = start;
    size_t i = 0;
    while (i < raw.size()) {
        size_t furthest = i;
        for (size_t j = raw.size() - 1; j > i; --j) {
            if (has_line_of_sight(anchor, raw[j])) {
                furthest = j;
                break;
            }
        }
        out_waypoints.push_back(raw[furthest]);
        anchor = raw[furthest];
        i = furthest + 1;
    }
    return true;
}

// ---------------------------------------------------------------------------
// NpcSystem — Living World AI (Senses, Collect/Carry/Use/Return Chains, Smooth Motion)
// ---------------------------------------------------------------------------
void NpcSystem::init_test_grounds_npcs(const WorldScene& scene, SmartObjectRegistry* slots) {
    nav_.rebuild_from_scene(scene);
    agents_.clear();

    NpcAgent mateus;
    mateus.id = 1;
    mateus.actor_id = "npc_mateus";
    mateus.name = "Mateus";
    mateus.role = "Morador Técnico";
    mateus.position = {-3.8f, 0.0f, 8.6f};
    mateus.stuck_anchor = mateus.position;
    mateus.walk_speed = 1.68f;
    mateus.max_catchup_speed = mateus.walk_speed * 2.15f;
    mateus.shirt_color = {0.84f, 0.45f, 0.22f};
    mateus.pants_color = {0.16f, 0.20f, 0.28f};
    mateus.skin_color  = {0.42f, 0.26f, 0.16f};
    mateus.needs = {76.0f, 62.0f, 44.0f, 70.0f};
    mateus.personality = {0.82f, 0.72f, 0.70f, 0.85f};
    mateus.speech_line = "Vou ver a fita cassete para pôr o rádio a tocar.";

    NpcAgent ana;
    ana.id = 2;
    ana.actor_id = "npc_ana";
    ana.name = "Ana";
    ana.role = "Arquiteta Local";
    ana.position = {4.2f, 0.0f, 7.6f};
    ana.stuck_anchor = ana.position;
    ana.walk_speed = 1.56f;
    ana.max_catchup_speed = ana.walk_speed * 2.15f;
    ana.shirt_color = {0.20f, 0.62f, 0.56f};
    ana.pants_color = {0.22f, 0.22f, 0.26f};
    ana.skin_color  = {0.48f, 0.30f, 0.19f};
    ana.needs = {68.0f, 74.0f, 38.0f, 75.0f};
    ana.personality = {0.90f, 0.85f, 0.80f, 0.80f};
    ana.speech_line = "Vou organizar as anotações na mesa.";

    NpcAgent kito;
    kito.id = 3;
    kito.actor_id = "npc_kito";
    kito.name = "Kito";
    kito.role = "Vigilante do Bairro";
    kito.position = {0.6f, 0.0f, -4.2f};
    kito.stuck_anchor = kito.position;
    kito.walk_speed = 1.80f;
    kito.max_catchup_speed = kito.walk_speed * 2.15f;
    kito.shirt_color = {0.34f, 0.46f, 0.68f};
    kito.pants_color = {0.18f, 0.19f, 0.22f};
    kito.skin_color  = {0.38f, 0.24f, 0.15f};
    kito.needs = {86.0f, 52.0f, 48.0f, 74.0f};
    kito.personality = {0.68f, 0.58f, 0.75f, 0.72f};
    kito.speech_line = "A fazer a ronda e verificar as chaves.";

    agents_.push_back(mateus);
    agents_.push_back(ana);
    agents_.push_back(kito);

    // Kick off first autonomous goals immediately on a non-const copy only when stepped,
    // or seed gentle initial patrol waypoints so agents start moving smoothly on tick 1.
    WorldScene mutable_copy = scene;
    for (auto& a : agents_) {
        choose_next_goal(a, mutable_copy, slots, nullptr, 0.0);
    }
}

void NpcSystem::assign_path(NpcAgent& npc, std::vector<Vec3> waypoints) {
    npc.route_origin = npc.position;
    npc.path = std::move(waypoints);
    npc.path_index = 0;
    npc.route_id++;
    float total = 0.0f;
    Vec3 prev = npc.route_origin;
    for (const auto& wp : npc.path) {
        total += std::hypot(wp.x - prev.x, wp.z - prev.z);
        prev = wp;
    }
    npc.route_total_length = total;
    npc.route_progress = 0.0f;
}

void NpcSystem::clear_path(NpcAgent& npc) {
    npc.path.clear();
    npc.path_index = 0;
    npc.route_total_length = 0.0f;
    npc.route_progress = 0.0f;
}

void NpcSystem::update_route_progress(NpcAgent& npc) const {
    if (npc.path.empty()) {
        npc.route_progress = 0.0f;
        return;
    }
    float best_dist_sq = 1e18f;
    float best_arc = npc.route_progress;
    float accum = 0.0f;
    Vec3 prev = npc.route_origin;
    for (size_t i = 0; i < npc.path.size(); ++i) {
        const Vec3& curr = npc.path[i];
        const float sx = curr.x - prev.x;
        const float sz = curr.z - prev.z;
        const float seg_len_sq = sx * sx + sz * sz;
        const float seg_len = std::sqrt(seg_len_sq);
        float t = 0.0f;
        if (seg_len_sq > 1e-6f) {
            t = clampf(((npc.position.x - prev.x) * sx + (npc.position.z - prev.z) * sz) / seg_len_sq, 0.0f, 1.0f);
        }
        const float px = prev.x + sx * t;
        const float pz = prev.z + sz * t;
        const float dx = npc.position.x - px;
        const float dz = npc.position.z - pz;
        const float d2 = dx * dx + dz * dz;
        if (d2 < best_dist_sq) {
            best_dist_sq = d2;
            best_arc = accum + seg_len * t;
        }
        accum += seg_len;
        prev = curr;
    }
    npc.route_progress = clampf(best_arc, 0.0f, npc.route_total_length);
}

NpcInterruptPolicy NpcSystem::classify_interrupt_policy(const NpcAgent& npc) {
    // 1. Seated / lying or already transitioning out of furniture -> MUST exit posture cleanly first!
    if (npc.seated || npc.lying || npc.posture_transition != NpcPostureTransition::None) {
        return NpcInterruptPolicy::GracefulExit;
    }
    // 2. Actively completing a critical world-object interaction beat (radio/chest/door toggle, pickup/place)
    if (npc.state == NpcState::UsingObject && npc.reach_timer > 0.05f) {
        return NpcInterruptPolicy::FinishCriticalAction;
    }
    // 3. Physically carrying a world prop in hand -> preserve ownership / navigate to return cleanly
    if (!npc.held_entity_id.empty()) {
        return NpcInterruptPolicy::PreserveHeldItem;
    }
    // 4. Patrol, Idle, Socializing, ReactPlayer without posture lock or held item
    return NpcInterruptPolicy::ImmediateInterrupt;
}

void NpcSystem::begin_graceful_posture_exit(NpcAgent& npc, WorldScene& scene, EventBus* bus, double sim_time) {
    if (npc.posture_transition != NpcPostureTransition::None) return;
    const bool was_lying = npc.lying;
    npc.posture_transition = was_lying ? NpcPostureTransition::GettingUp : NpcPostureTransition::StandingUp;
    npc.posture_transition_duration = was_lying ? 0.95f : 0.65f;
    npc.posture_transition_timer = npc.posture_transition_duration;

    // Target stand-up exit point beside furniture (continuous motion, ZERO instant snap!)
    npc.posture_exit_target = npc.position;
    if (!npc.dest_entity_id.empty()) {
        if (Entity* furn = scene.find_by_entity_id(npc.dest_entity_id)) {
            npc.posture_exit_target = compute_approach_point(*furn, npc.position);
        }
    } else if (!npc.reserved_object_id.empty()) {
        if (Entity* furn = scene.find_by_entity_id(npc.reserved_object_id)) {
            npc.posture_exit_target = compute_approach_point(*furn, npc.position);
        }
    }
    npc.task_label = was_lying ? "A levantar-se da cama" : "A levantar-se da cadeira";
    if (bus) {
        bus->emit("NPC_POSTURE_EXIT_STARTED", sim_time, npc.actor_id, npc.reserved_object_id,
                  was_lying ? "{\"from\":\"lying\"}" : "{\"from\":\"seated\"}");
    }
}

void NpcSystem::dispatch_return_item_task(NpcAgent& npc, WorldScene& scene) {
    if (npc.held_entity_id.empty()) return;
    if (Entity* item = scene.find_by_entity_id(npc.held_entity_id)) {
        Entity ghost = *item;
        ghost.position = item->home_position;
        Vec3 ret_wp = compute_approach_point(ghost, npc.position);
        std::vector<Vec3> wps;
        if (!nav_.find_path(npc.position, ret_wp, wps)) {
            wps = {ret_wp};
        }
        assign_path(npc, std::move(wps));
        npc.task_phase = NpcTaskPhase::ReturnItem;
        npc.task_label = "A devolver " + item->name + " à mesa";
        npc.speech_line = "Vou devolver " + item->name + " no sítio.";
        npc.state = NpcState::Walking;
        npc.state_timer = 18.0f;
        npc.stuck_anchor = npc.position;
        npc.stuck_timer = 0.0f;
    }
}

bool NpcSystem::step_posture_transition(
    NpcAgent& npc,
    WorldScene& scene,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time,
    float dt
) {
    if (npc.posture_transition == NpcPostureTransition::None) return false;

    npc.posture_transition_timer = std::max(0.0f, npc.posture_transition_timer - dt);
    const float progress = (npc.posture_transition_duration > 1e-4f)
        ? clampf(1.0f - (npc.posture_transition_timer / npc.posture_transition_duration), 0.0f, 1.0f)
        : 1.0f;

    // First 45% of transition: stand upright in-place; remaining 55%: glide smoothly to exit point beside furniture!
    float dist_to_exit = 0.0f;
    if (progress >= 0.45f) {
        npc.seated = false;
        npc.lying = false;
        const float dx = npc.posture_exit_target.x - npc.position.x;
        const float dz = npc.posture_exit_target.z - npc.position.z;
        const float d = std::hypot(dx, dz);
        dist_to_exit = d;
        const float max_exit_spd = 1.45f; // Controlled human step-out speed (ZERO snap!)
        if (d > 0.01f) {
            const float step_d = std::min(d, max_exit_spd * dt);
            const float vx = (dx / d) * (step_d / std::max(0.001f, dt));
            const float vz = (dz / d) * (step_d / std::max(0.001f, dt));
            npc.position.x += (dx / d) * step_d;
            npc.position.z += (dz / d) * step_d;
            dist_to_exit = std::max(0.0f, d - step_d);
            npc.velocity = {vx, 0.0f, vz};
            npc.yaw = std::atan2(dx, -dz);
        } else {
            npc.velocity = {0.0f, 0.0f, 0.0f};
        }
    } else {
        npc.velocity = {0.0f, 0.0f, 0.0f};
        dist_to_exit = std::hypot(npc.posture_exit_target.x - npc.position.x,
                                  npc.posture_exit_target.z - npc.position.z);
    }

    npc.angular_vel = 0.0f;
    npc.accel_fwd = 0.0f;
    npc.ground_slope = 0.0f;
    sync_held_item_position(npc, scene);

    if (npc.posture_transition_timer <= 0.0f && dist_to_exit <= 0.06f) {
        npc.seated = false;
        npc.lying = false;
        npc.posture_transition = NpcPostureTransition::None;
        npc.posture_transition_duration = 0.0f;
        npc.velocity = {0.0f, 0.0f, 0.0f};
        if (slots && !npc.reserved_object_id.empty()) {
            slots->release_slot(npc.reserved_object_id, npc.actor_id);
            npc.reserved_object_id.clear();
        }
        if (bus) {
            bus->emit("NPC_POSTURE_EXIT_COMPLETED", sim_time, npc.actor_id, "", "{}");
        }

        const bool was_interrupt = npc.pending_interrupt;
        const bool must_return = npc.pending_return_item;
        npc.pending_interrupt = false;
        npc.pending_return_item = false;
        npc.pending_interrupt_reason.clear();

        if (!npc.held_entity_id.empty() && (must_return || !was_interrupt)) {
            dispatch_return_item_task(npc, scene);
        } else if (was_interrupt) {
            // Post-exit ready for next goal or idle reaction without snapping or dropping held item!
            npc.state = NpcState::Idle;
            npc.state_timer = 0.4f;
            clear_path(npc);
        } else {
            choose_next_goal(npc, scene, slots, bus, sim_time);
        }
    }
    return true;
}

NpcInterruptOutcome NpcSystem::request_activity_interrupt(
    uint32_t npc_id,
    const std::string& reason,
    WorldScene& scene,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time,
    bool require_return_item
) {
    NpcInterruptOutcome out{};
    for (auto& npc : agents_) {
        if (npc.id != npc_id) continue;
        out.policy = classify_interrupt_policy(npc);
        npc.last_decision_reason = "InterruptPolicy: " + reason;

        if (out.policy == NpcInterruptPolicy::GracefulExit) {
            // Never teleport off chair/bed: start/continue graceful stand-up transition!
            npc.pending_interrupt = true;
            npc.pending_return_item = require_return_item || !npc.held_entity_id.empty();
            npc.pending_interrupt_reason = reason;
            begin_graceful_posture_exit(npc, scene, bus, sim_time);
            out.accepted = true;
            out.deferred = true;
            out.action_taken = "graceful_posture_exit_started";
            return out;
        }

        if (out.policy == NpcInterruptPolicy::FinishCriticalAction) {
            // Finish critical interaction beat (<= 1s) cleanly before transitioning
            npc.pending_interrupt = true;
            npc.pending_return_item = require_return_item || !npc.held_entity_id.empty();
            npc.pending_interrupt_reason = reason;
            npc.state_timer = std::min(npc.state_timer, std::max(0.05f, npc.reach_timer));
            out.accepted = true;
            out.deferred = true;
            out.action_taken = "deferred_until_critical_action_completes";
            return out;
        }

        if (out.policy == NpcInterruptPolicy::PreserveHeldItem) {
            // Release furniture reservation if any (not seated), keep held item coherent in hand!
            if (slots && !npc.reserved_object_id.empty()) {
                slots->release_slot(npc.reserved_object_id, npc.actor_id);
                npc.reserved_object_id.clear();
            }
            if (require_return_item) {
                dispatch_return_item_task(npc, scene);
                out.accepted = true;
                out.deferred = true;
                out.action_taken = "navigating_to_return_held_item";
            } else {
                // Pause current travel while preserving held_entity_id & carrier_actor_id!
                npc.state = NpcState::Idle;
                npc.state_timer = 1.2f;
                clear_path(npc);
                sync_held_item_position(npc, scene);
                out.accepted = true;
                out.deferred = false;
                out.action_taken = "interrupted_preserving_held_item";
            }
            return out;
        }

        // ImmediateInterrupt: release reservation if any and clear current patrol/social path cleanly
        if (slots && !npc.reserved_object_id.empty()) {
            slots->release_slot(npc.reserved_object_id, npc.actor_id);
            npc.reserved_object_id.clear();
        }
        npc.social_partner_id = 0;
        npc.pickup_entity_id.clear();
        npc.dest_entity_id.clear();
        npc.task_phase = NpcTaskPhase::None;
        clear_path(npc);
        npc.state = NpcState::Idle;
        npc.state_timer = 0.25f;
        out.accepted = true;
        out.deferred = false;
        out.action_taken = "interrupted_immediately";
        if (bus) {
            bus->emit("NPC_ACTIVITY_INTERRUPTED", sim_time, npc.actor_id, "", "{\"policy\":\"immediate\"}");
        }
        return out;
    }
    return out;
}

Vec3 NpcSystem::compute_approach_point(const Entity& target, const Vec3& from_pos) const {
    const float c = std::cos(target.rotation_y);
    const float s = std::sin(target.rotation_y);
    const Vec3 forward{-s, 0.0f, -c}; // local -Z is front of chair/furniture
    const Vec3 right{c, 0.0f, -s};

    if (target.kind == EntityKind::Chair) {
        // Approach cleanly from the open side/back-side so NPC never walks through Table_01!
        const Vec3 side_a = target.position + right * 0.68f + forward * -0.15f;
        const Vec3 side_b = target.position - right * 0.68f + forward * -0.15f;
        const Vec3 behind = target.position - forward * 0.78f;
        const float da = (side_a - from_pos).length();
        const float db = (side_b - from_pos).length();
        Vec3 best = (da < db) ? side_a : side_b;
        int gx = 0, gz = 0;
        if (nav_.world_to_cell(best.x, best.z, gx, gz) && nav_.is_walkable(gx, gz)) return best;
        return behind;
    }

    if (target.kind == EntityKind::Bed) {
        // West open side of Bed_01 (x = 6.2 -> approach at x = 4.95)
        return {target.position.x - target.size.x * 0.5f - 0.55f, 0.0f, target.position.z};
    }

    if (target.kind == EntityKind::Radio || target.tag == "nsambo_prop") {
        // Items sitting on Table_01 (x in [-7.2..-4.0], z near 6.2 -> stand clearly on open north side z=5.02!)
        if (target.position.x > -7.2f && target.position.x < -4.0f && std::fabs(target.position.z - 6.2f) < 0.85f) {
            return {clampf(target.position.x, -6.6f, -4.6f), 0.0f, 5.02f};
        }
        // Items sitting on bedside Table_02 (x near 7.65, z near 5.75) -> stand just north of it
        if (std::fabs(target.position.x - 7.65f) < 0.85f && std::fabs(target.position.z - 5.75f) < 0.85f) {
            return {target.position.x, 0.0f, target.position.z - 0.85f};
        }
        // Item was moved elsewhere in the world (e.g. dropped by player): approach its ACTUAL current position!
        Vec3 dir = from_pos - target.position;
        dir.y = 0.0f;
        float len = dir.length();
        if (len < 0.01f) dir = {0.0f, 0.0f, -1.0f};
        else dir = dir * (1.0f / len);
        return {target.position.x + dir.x * 0.78f, 0.0f, target.position.z + dir.z * 0.78f};
    }

    if (target.kind == EntityKind::Chest) {
        return {target.position.x, 0.0f, target.position.z + target.size.z * 0.5f + 0.62f};
    }

    if (target.kind == EntityKind::Door) {
        const float z_off = (from_pos.z >= target.position.z) ? 0.95f : -0.95f;
        return {target.position.x, 0.0f, target.position.z + z_off};
    }

    // Generic stand-off point toward approaching actor
    Vec3 dir = from_pos - target.position;
    dir.y = 0.0f;
    float len = dir.length();
    if (len < 0.01f) dir = {0.0f, 0.0f, 1.0f};
    else dir = dir * (1.0f / len);
    const float rad = std::max(target.size.x, target.size.z) * 0.5f + 0.65f;
    return {target.position.x + dir.x * rad, 0.0f, target.position.z + dir.z * rad};
}

Vec3 NpcSystem::compute_hand_position(const NpcAgent& npc) const {
    const float sy = std::sin(npc.yaw);
    const float cy = std::cos(npc.yaw);
    // Right hand in local space: x = +0.28 (right), y = 0.96 (waist/chest), z = -0.28 (slightly forward)
    // Facing direction in Cúanda is (sin(yaw), 0, -cos(yaw)); right is (cos(yaw), 0, sin(yaw))
    const float forward_reach = npc.seated ? 0.36f : (npc.reach_timer > 0.0f ? 0.44f : 0.28f);
    const float hand_y = npc.seated ? (npc.position.y + 0.88f) : (npc.position.y + 0.98f);
    const float side_x = npc.seated ? 0.14f : 0.28f;
    return {
        npc.position.x + cy * side_x + sy * forward_reach,
        hand_y,
        npc.position.z + sy * side_x - cy * forward_reach
    };
}

void NpcSystem::sync_held_item_position(const NpcAgent& npc, WorldScene& scene) const {
    if (npc.held_entity_id.empty()) return;
    if (Entity* item = scene.find_by_entity_id(npc.held_entity_id)) {
        // Strict ownership invariant: never hijack an item carried by another actor (e.g. player_001)!
        if (item->carrier_actor_id != npc.actor_id) return;
        item->position = compute_hand_position(npc);
        item->rotation_y = npc.yaw;
    }
}

void NpcSystem::on_item_claimed_by_actor(
    const std::string& entity_id,
    const std::string& actor_id,
    WorldScene& scene,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time
) {
    if (entity_id.empty()) return;
    for (auto& npc : agents_) {
        if (npc.actor_id == actor_id) continue;
        const bool was_targeting = (npc.pickup_entity_id == entity_id);
        const bool was_holding = (npc.held_entity_id == entity_id);
        if (!was_targeting && !was_holding) continue;

        if (was_holding) {
            npc.held_entity_id.clear();
        }
        if (was_targeting) {
            npc.pickup_entity_id.clear();
        }
        // Cancel the interrupted pickup chain cleanly and choose a fresh goal!
        if (npc.task_phase == NpcTaskPhase::GoToPickup || was_holding) {
            if (slots && !npc.reserved_object_id.empty()) {
                slots->release_slot(npc.reserved_object_id, npc.actor_id);
                npc.reserved_object_id.clear();
            }
            npc.task_phase = NpcTaskPhase::None;
            npc.dest_entity_id.clear();
            npc.target_entity_id = 0;
            clear_path(npc);
            npc.state = NpcState::Idle;
            npc.state_timer = 0.6f;
            npc.speech_line = "Ok, podes ficar com isso!";
            if (bus) {
                bus->emit("NPC_PICKUP_CANCELLED", sim_time, npc.actor_id, entity_id,
                          "{\"claimed_by\":\"" + actor_id + "\"}");
            }
            (void)scene;
        }
    }
}

void NpcSystem::return_held_item_home(NpcAgent& npc, WorldScene& scene, EventBus* bus, double sim_time) {
    if (npc.held_entity_id.empty()) return;
    if (Entity* item = scene.find_by_entity_id(npc.held_entity_id)) {
        if (item->carrier_actor_id == npc.actor_id) {
            const float dist_home = std::hypot(item->home_position.x - npc.position.x,
                                               item->home_position.z - npc.position.z);
            if (dist_home <= 2.4f) {
                item->position = item->home_position;
                item->rotation_y = 0.0f;
            } else {
                // Place cleanly right in front of the NPC on the ground instead of teleporting across the room!
                const float sy = std::sin(npc.yaw);
                const float cy = std::cos(npc.yaw);
                item->position = {
                    clampf(npc.position.x + sy * 0.55f, -18.0f, 18.0f),
                    npc.position.y,
                    clampf(npc.position.z - cy * 0.55f, -18.0f, 18.0f)
                };
                item->rotation_y = npc.yaw;
            }
            item->carrier_actor_id.clear();
            if (bus) {
                bus->emit("NPC_PLACED_ITEM", sim_time, npc.actor_id, item->entity_id, "{}");
            }
        }
    }
    npc.held_entity_id.clear();
}

void NpcSystem::update_mood(NpcAgent& npc, const WorldScene& scene) const {
    // World sensing: check if Radio_01 is ON nearby
    bool hears_music = false;
    for (const auto& e : scene.entities) {
        if (e.kind == EntityKind::Radio && e.state_open) {
            const float d = (e.position - npc.position).length();
            if (d < 13.5f) {
                hears_music = true;
                break;
            }
        }
    }
    if (npc.needs.energy < 34.0f) npc.mood = "Cansado";
    else if (hears_music && npc.needs.comfort > 45.0f) npc.mood = "Animado";
    else if (npc.state == NpcState::Socializing || npc.state == NpcState::ReactPlayer) npc.mood = "Sociável";
    else if (!npc.held_entity_id.empty()) npc.mood = "Focado";
    else if (npc.needs.curiosity < 48.0f) npc.mood = "Curioso";
    else npc.mood = "Contente";
}

void NpcSystem::choose_next_goal(
    NpcAgent& npc,
    WorldScene& scene,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time
) {
    // Release any previous SmartObject reservation cleanly & return any orphaned item
    if (slots && !npc.reserved_object_id.empty()) {
        slots->release_slot(npc.reserved_object_id, npc.actor_id);
        npc.reserved_object_id.clear();
    }
    if (!npc.held_entity_id.empty()) {
        return_held_item_home(npc, scene, bus, sim_time);
    }

    npc.seated = false;
    npc.lying = false;
    npc.target_entity_id = 0;
    npc.pickup_entity_id.clear();
    npc.dest_entity_id.clear();
    npc.task_phase = NpcTaskPhase::None;
    npc.decision_counter++;

    auto prop_available = [&](const std::string& eid) -> Entity* {
        Entity* e = scene.find_by_entity_id(eid);
        if (!e || !e->carrier_actor_id.empty()) return nullptr;
        // Also ensure no other NPC is already walking to pick up this exact prop
        for (const auto& other : agents_) {
            if (other.id != npc.id && other.pickup_entity_id == eid) return nullptr;
        }
        return e;
    };

    const Entity* radio = scene.find_by_entity_id("radio_01");
    const bool radio_on = (radio != nullptr && radio->state_open);

    // -----------------------------------------------------------------------
    // Utility AI Scoring — picks the most coherent interconnected world goal!
    // -----------------------------------------------------------------------
    const float fatigue_score   = (100.0f - npc.needs.energy) * 1.35f;
    const float curiosity_score = (100.0f - npc.needs.curiosity) * (0.95f + npc.personality.curiosity_bias * 0.45f);
    const float music_score     = (!radio_on ? 58.0f : 22.0f) + (100.0f - npc.needs.comfort) * 0.6f;

    const uint32_t roll = (npc.decision_counter * 7u + npc.id * 3u) % 6u;

    // Option A: Rest when genuinely tired (Bed or Chair with atomic SmartObject slot!)
    if (fatigue_score > 68.0f) {
        const bool prefer_bed = (npc.needs.energy < 28.0f);
        for (const auto& e : scene.entities) {
            const bool is_rest = prefer_bed ? (e.kind == EntityKind::Bed)
                                            : (e.kind == EntityKind::Chair || e.kind == EntityKind::Bed);
            if (!is_rest || e.entity_id == npc.last_visited_object_id) continue;
            if (slots && !slots->is_free(e.entity_id)) continue;

            Vec3 wp = compute_approach_point(e, npc.position);
            std::vector<Vec3> found_path;
            if (nav_.find_path(npc.position, wp, found_path)) {
                if (slots && slots->reserve_slot(e.entity_id, npc.actor_id, sim_time, 25.0) != ReserveResult::Success) {
                    continue;
                }
                assign_path(npc, std::move(found_path));
                npc.reserved_object_id = e.entity_id;
                npc.dest_entity_id = e.entity_id;
                npc.target_entity_id = e.id;
                npc.task_kind = (e.kind == EntityKind::Bed) ? NpcTaskKind::RestBed : NpcTaskKind::SitChair;
                npc.task_phase = NpcTaskPhase::GoToDestination;
                npc.task_label = (e.kind == EntityKind::Bed) ? "Ir descansar na cama" : ("Ir sentar em " + e.name);
                npc.state = NpcState::Walking;
                npc.state_timer = 18.0f;
                npc.stuck_anchor = npc.position;
                npc.stuck_timer = 0.0f;
                npc.speech_line = (e.kind == EntityKind::Bed)
                    ? "Preciso de descansar um pouco na cama."
                    : "Vou sentar-me um bocado à mesa.";
                npc.last_decision_reason = "UtilityAI: fadiga alta -> " + e.entity_id;
                return;
            }
        }
    }

    // Option B: Interconnected Chain — Collect Cassette -> Bring to Radio_01 -> Turn Radio ON!
    if ((music_score > 52.0f || roll == 0) && npc.last_visited_object_id != "radio_01") {
        if (Entity* cassette = prop_available("nsambo_cassette")) {
            Vec3 wp = compute_approach_point(*cassette, npc.position);
            std::vector<Vec3> found_path;
            if (nav_.find_path(npc.position, wp, found_path)) {
                assign_path(npc, std::move(found_path));
                npc.pickup_entity_id = cassette->entity_id;
                npc.dest_entity_id = "radio_01";
                npc.target_entity_id = cassette->id;
                npc.task_kind = NpcTaskKind::UseRadioWithCassette;
                npc.task_phase = NpcTaskPhase::GoToPickup;
                npc.task_label = "Pegar na cassete para pôr no rádio";
                npc.state = NpcState::Walking;
                npc.state_timer = 18.0f;
                npc.stuck_anchor = npc.position;
                npc.stuck_timer = 0.0f;
                npc.speech_line = radio_on
                    ? "Vou trocar a fita cassete no rádio!"
                    : "Vou buscar a cassete para ligar o Rádio Cúanda FM!";
                npc.last_decision_reason = "Chain: nsambo_cassette -> radio_01";
                return;
            }
        }
    }

    // Option C: Interconnected Chain — Collect House Key -> Unlock/Inspect Chest_01 or Test_Door_01!
    if ((roll == 1 || roll == 4) && npc.last_visited_object_id != "nsambo_housekey") {
        if (Entity* key = prop_available("nsambo_housekey")) {
            Vec3 wp = compute_approach_point(*key, npc.position);
            std::vector<Vec3> found_path;
            if (nav_.find_path(npc.position, wp, found_path)) {
                assign_path(npc, std::move(found_path));
                npc.pickup_entity_id = key->entity_id;
                npc.dest_entity_id = (roll == 1) ? "chest_01" : "test_door_01";
                npc.target_entity_id = key->id;
                npc.task_kind = NpcTaskKind::UseKeyOnTarget;
                npc.task_phase = NpcTaskPhase::GoToPickup;
                npc.task_label = (roll == 1) ? "Buscar chave para abrir o baú" : "Buscar chave para verificar a porta";
                npc.state = NpcState::Walking;
                npc.state_timer = 20.0f;
                npc.stuck_anchor = npc.position;
                npc.stuck_timer = 0.0f;
                npc.speech_line = (roll == 1)
                    ? "Vou buscar a chave na mesinha para abrir o baú."
                    : "Vou buscar a chave para ver se a porta está firme.";
                npc.last_decision_reason = "Chain: nsambo_housekey -> " + npc.dest_entity_id;
                return;
            }
        }
    }

    // Option D: Interconnected Chain — Collect Torn Note -> Sit in Free Chair to Read!
    if ((roll == 2 || curiosity_score > 58.0f) && npc.last_visited_object_id != "nsambo_notepage") {
        if (Entity* note = prop_available("nsambo_notepage")) {
            Entity* free_chair = nullptr;
            for (auto& e : scene.entities) {
                if (e.kind == EntityKind::Chair && (!slots || slots->is_free(e.entity_id))) {
                    free_chair = &e;
                    break;
                }
            }
            if (free_chair) {
                Vec3 wp = compute_approach_point(*note, npc.position);
                std::vector<Vec3> found_path;
                if (nav_.find_path(npc.position, wp, found_path)) {
                    if (!slots || slots->reserve_slot(free_chair->entity_id, npc.actor_id, sim_time, 30.0) == ReserveResult::Success) {
                        assign_path(npc, std::move(found_path));
                        npc.reserved_object_id = free_chair->entity_id;
                        npc.pickup_entity_id = note->entity_id;
                        npc.dest_entity_id = free_chair->entity_id;
                        npc.target_entity_id = note->id;
                        npc.task_kind = NpcTaskKind::ReadNoteOnChair;
                        npc.task_phase = NpcTaskPhase::GoToPickup;
                        npc.task_label = "Pegar na nota e ler sentado";
                        npc.state = NpcState::Walking;
                        npc.state_timer = 20.0f;
                        npc.stuck_anchor = npc.position;
                        npc.stuck_timer = 0.0f;
                        npc.speech_line = "Vou pegar na nota para ler sentado na cadeira.";
                        npc.last_decision_reason = "Chain: nsambo_notepage -> " + free_chair->entity_id;
                        return;
                    }
                }
            }
        }
    }

    // Option E: Interconnected Chain — Collect Flashlight -> Patrol Ramp / Elevated Deck / Courtyard!
    if (roll == 3 && npc.last_visited_object_id != "nsambo_flashlight") {
        if (Entity* flash = prop_available("nsambo_flashlight")) {
            Vec3 wp = compute_approach_point(*flash, npc.position);
            std::vector<Vec3> found_path;
            if (nav_.find_path(npc.position, wp, found_path)) {
                assign_path(npc, std::move(found_path));
                npc.pickup_entity_id = flash->entity_id;
                npc.dest_entity_id = "ramp_slope_01";
                npc.target_entity_id = flash->id;
                npc.task_kind = NpcTaskKind::PatrolWithFlashlight;
                npc.task_phase = NpcTaskPhase::GoToPickup;
                npc.task_label = "Pegar na lanterna para patrulha";
                npc.state = NpcState::Walking;
                npc.state_timer = 20.0f;
                npc.stuck_anchor = npc.position;
                npc.stuck_timer = 0.0f;
                npc.speech_line = "Vou levar a lanterna para inspecionar o deck elevado.";
                npc.last_decision_reason = "Chain: nsambo_flashlight -> patrol";
                return;
            }
        }
    }

    // Option F: Coherent Courtyard / Sidewalk / Ramp Exploration Patrol
    static const Vec3 kPatrolPoints[] = {
        {-1.8f, 0.0f,  5.2f},
        { 3.8f, 0.0f,  3.8f},
        {-8.5f, 0.0f, -1.8f}, // Top of Elevated_Deck via Ramp/Stairs!
        { 0.0f, 0.0f, -4.1f}, // Sidewalk South
        {-5.6f, 0.0f,  3.6f}, // Near stairs/table
        { 5.2f, 0.0f, -4.1f},
        {-0.4f, 0.0f,  9.2f},
    };
    const size_t idx = static_cast<size_t>(npc.decision_counter + npc.id * 2u) % 7u;
    Vec3 goal = kPatrolPoints[idx];
    std::vector<Vec3> patrol_path;
    if (!nav_.find_path(npc.position, goal, patrol_path)) {
        patrol_path = {goal};
    }
    assign_path(npc, std::move(patrol_path));
    npc.task_kind = NpcTaskKind::Patrol;
    npc.task_phase = NpcTaskPhase::GoToDestination;
    npc.task_label = "A caminhar pelo bairro";
    npc.state = NpcState::Walking;
    npc.state_timer = 15.0f;
    npc.stuck_anchor = npc.position;
    npc.stuck_timer = 0.0f;
    npc.speech_line = radio_on
        ? "Boa música a tocar no pátio!"
        : "A dar uma volta para ver como está tudo.";
    npc.last_decision_reason = "Patrol waypoint #" + std::to_string(idx);
}

void NpcSystem::on_arrived_at_waypoint(
    NpcAgent& npc,
    WorldScene& scene,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time
) {
    npc.velocity = {0.0f, 0.0f, 0.0f};

    // Phase 1 -> Picked up prop! Now carry it to destination!
    if (npc.task_phase == NpcTaskPhase::GoToPickup) {
        Entity* item = scene.find_by_entity_id(npc.pickup_entity_id);
        if (!item || !item->carrier_actor_id.empty()) {
            choose_next_goal(npc, scene, slots, bus, sim_time);
            return;
        }
        // Strict physical proximity check: NEVER teleport a prop into an NPC's hand from far away!
        const float pickup_dist_xz = std::hypot(item->position.x - npc.position.x,
                                                item->position.z - npc.position.z);
        const float pickup_dy = std::fabs(item->position.y - npc.position.y);
        constexpr float kMaxPickupReachDist = 1.75f;
        if (pickup_dist_xz > kMaxPickupReachDist || pickup_dy > 1.65f) {
            if (npc.state_timer > 3.5f) {
                Vec3 approach = compute_approach_point(*item, npc.position);
                std::vector<Vec3> retry_path;
                const float approach_dist = std::hypot(approach.x - npc.position.x, approach.z - npc.position.z);
                if (approach_dist > 0.35f && nav_.find_path(npc.position, approach, retry_path)) {
                    assign_path(npc, std::move(retry_path));
                    npc.state = NpcState::Walking;
                    npc.state_timer = std::min(npc.state_timer, 10.0f);
                    npc.stuck_anchor = npc.position;
                    npc.stuck_timer = 0.0f;
                    return;
                }
            }
            if (bus) {
                bus->emit("NPC_PICKUP_ABORTED_TOO_FAR", sim_time, npc.actor_id, item->entity_id,
                          "{\"dist_m\":" + std::to_string(pickup_dist_xz) + "}");
            }
            choose_next_goal(npc, scene, slots, bus, sim_time);
            return;
        }
        // Face the prop before reaching out!
        const Vec3 to_item = item->position - npc.position;
        if (std::hypot(to_item.x, to_item.z) > 0.05f) {
            npc.yaw = std::atan2(to_item.x, -to_item.z);
        }
        // Claim prop physically into right hand!
        item->carrier_actor_id = npc.actor_id;
        npc.held_entity_id = item->entity_id;
        npc.pickup_entity_id.clear();
        npc.reach_timer = 0.65f;
        sync_held_item_position(npc, scene);
        if (bus) bus->emit("NPC_PICKED_ITEM", sim_time, npc.actor_id, item->entity_id, "{}");

        // Determine destination waypoint for phase 2
        Vec3 dest_wp{0.0f, 0.0f, 4.0f};
        if (npc.task_kind == NpcTaskKind::PatrolWithFlashlight) {
            dest_wp = {-7.2f, 0.0f, -1.8f}; // Walk up ramp/stairs onto Elevated_Deck!
            npc.task_label = "A patrulhar com a lanterna";
            npc.speech_line = "Lanterna na mão! Vou verificar lá em cima no deck.";
        } else if (Entity* dest = scene.find_by_entity_id(npc.dest_entity_id)) {
            dest_wp = compute_approach_point(*dest, npc.position);
            npc.target_entity_id = dest->id;
            if (npc.task_kind == NpcTaskKind::UseRadioWithCassette) {
                npc.task_label = "A levar a cassete para o rádio";
                npc.speech_line = "Com a cassete na mão — vou pôr música!";
            } else if (npc.task_kind == NpcTaskKind::UseKeyOnTarget) {
                npc.task_label = "A levar a chave para " + dest->name;
                npc.speech_line = "Chave na mão — vou verificar " + dest->name + ".";
            } else if (npc.task_kind == NpcTaskKind::ReadNoteOnChair) {
                npc.task_label = "A levar a nota para ler sentado";
                npc.speech_line = "Vou sentar-me para ler esta nota com calma.";
            }
        }

        std::vector<Vec3> dest_path;
        if (!nav_.find_path(npc.position, dest_wp, dest_path)) {
            dest_path = {dest_wp};
        }
        assign_path(npc, std::move(dest_path));
        npc.task_phase = NpcTaskPhase::GoToDestination;
        npc.state = NpcState::Walking;
        npc.state_timer = 20.0f;
        npc.stuck_anchor = npc.position;
        npc.stuck_timer = 0.0f;
        return;
    }

    // Phase 2 -> Arrived at destination! Perform real world action!
    if (npc.task_phase == NpcTaskPhase::GoToDestination) {
        if (npc.task_kind == NpcTaskKind::Patrol) {
            npc.state = NpcState::Idle;
            npc.state_timer = 2.2f;
            npc.task_phase = NpcTaskPhase::None;
            npc.needs.curiosity = std::min(100.0f, npc.needs.curiosity + 12.0f);
            return;
        }

        if (npc.task_kind == NpcTaskKind::PatrolWithFlashlight) {
            // Pause briefly at elevated deck looking around with flashlight, then return flashlight to table!
            npc.state = NpcState::UsingObject;
            npc.task_phase = NpcTaskPhase::PerformAction;
            npc.state_timer = 3.5f;
            npc.reach_timer = 1.2f;
            npc.needs.curiosity = std::min(100.0f, npc.needs.curiosity + 28.0f);
            npc.speech_line = "Tudo iluminado e seguro aqui no deck!";
            npc.last_visited_object_id = "nsambo_flashlight";
            return;
        }

        Entity* dest = scene.find_by_entity_id(npc.dest_entity_id);
        if (!dest) {
            choose_next_goal(npc, scene, slots, bus, sim_time);
            return;
        }

        // Face destination smoothly
        Vec3 to_d = dest->position - npc.position;
        if (to_d.length() > 0.05f) npc.yaw = std::atan2(to_d.x, -to_d.z);

        // Sitting on Chair (either resting OR reading Torn Note!)
        if (dest->kind == EntityKind::Chair) {
            if (slots) {
                auto occ = slots->occupy_slot(dest->entity_id, npc.actor_id);
                if (occ != ReserveResult::Success) {
                    choose_next_goal(npc, scene, slots, bus, sim_time);
                    return;
                }
            }
            npc.seated = true;
            npc.lying = false;
            npc.position = {dest->position.x, dest->position.y, dest->position.z};
            npc.yaw = dest->rotation_y; // Faces -Z directly toward Table_01 (back against backrest!)
            npc.state = NpcState::UsingObject;
            npc.task_phase = NpcTaskPhase::PerformAction;
            npc.state_timer = (npc.task_kind == NpcTaskKind::ReadNoteOnChair) ? 7.5f : 6.5f;
            npc.last_visited_object_id = (npc.task_kind == NpcTaskKind::ReadNoteOnChair) ? "nsambo_notepage" : dest->entity_id;
            npc.speech_line = (npc.task_kind == NpcTaskKind::ReadNoteOnChair)
                ? "A ler a nota: «Plano do bairro de Cúanda aprovado!»"
                : ("A descansar confortavelmente em " + dest->name + ".");
            npc.task_label = (npc.task_kind == NpcTaskKind::ReadNoteOnChair)
                ? "A ler nota sentado"
                : ("Sentado em " + dest->name);
            if (bus) bus->emit("NPC_SEATED", sim_time, npc.actor_id, dest->entity_id, "{}");
            return;
        }

        // Resting on Bed_01
        if (dest->kind == EntityKind::Bed) {
            if (slots) {
                auto occ = slots->occupy_slot(dest->entity_id, npc.actor_id);
                if (occ != ReserveResult::Success) {
                    choose_next_goal(npc, scene, slots, bus, sim_time);
                    return;
                }
            }
            npc.lying = true;
            npc.seated = false;
            npc.position = {dest->position.x, dest->position.y, dest->position.z};
            npc.yaw = dest->rotation_y;
            npc.state = NpcState::UsingObject;
            npc.task_phase = NpcTaskPhase::PerformAction;
            npc.state_timer = 8.0f;
            npc.last_visited_object_id = dest->entity_id;
            npc.task_label = "A descansar na cama";
            npc.speech_line = "A recuperar energia na cama...";
            if (bus) bus->emit("NPC_RESTING_BED", sim_time, npc.actor_id, dest->entity_id, "{}");
            return;
        }

        // Cassette -> Radio_01: ACTUALLY TURNS RADIO ON IN THE WORLD!
        if (dest->kind == EntityKind::Radio) {
            dest->state_open = true; // Real interconnected world effect!
            npc.reach_timer = 1.0f;
            npc.state = NpcState::UsingObject;
            npc.task_phase = NpcTaskPhase::PerformAction;
            npc.state_timer = 4.2f;
            npc.needs.comfort = std::min(100.0f, npc.needs.comfort + 25.0f);
            npc.needs.curiosity = std::min(100.0f, npc.needs.curiosity + 18.0f);
            npc.last_visited_object_id = dest->entity_id;
            npc.task_label = "A ouvir Rádio Cúanda FM";
            npc.speech_line = "Cassete no lugar! Rádio Cúanda FM ligado!";
            if (bus) bus->emit("NPC_RADIO_ON", sim_time, npc.actor_id, dest->entity_id, "{\"open\":true}");
            return;
        }

        // House Key -> Chest_01 or Test_Door_01: ACTUALLY TOGGLES CHEST/DOOR IN THE WORLD!
        if (dest->kind == EntityKind::Chest || dest->kind == EntityKind::Door) {
            dest->state_open = !dest->state_open;
            npc.reach_timer = 1.0f;
            npc.state = NpcState::UsingObject;
            npc.task_phase = NpcTaskPhase::PerformAction;
            npc.state_timer = 3.5f;
            npc.needs.curiosity = std::min(100.0f, npc.needs.curiosity + 22.0f);
            npc.last_visited_object_id = "nsambo_housekey";
            npc.task_label = (dest->kind == EntityKind::Chest) ? "A inspecionar o baú" : "A verificar a porta";
            npc.speech_line = (dest->kind == EntityKind::Chest)
                ? (dest->state_open ? "Abri o baú com a chave — tudo em ordem!" : "Fechei o baú à chave.")
                : (dest->state_open ? "Abri a porta para arejar o pátio." : "Tranquei a porta principal.");
            if (bus) {
                bus->emit("NPC_TOGGLED_OBJECT", sim_time, npc.actor_id, dest->entity_id,
                          dest->state_open ? "{\"open\":true}" : "{\"open\":false}");
            }
            return;
        }
    }

    // Phase 4 -> Returned item cleanly back to its table home spot!
    if (npc.task_phase == NpcTaskPhase::ReturnItem) {
        npc.reach_timer = 0.65f;
        return_held_item_home(npc, scene, bus, sim_time);
        npc.state = NpcState::Idle;
        npc.task_phase = NpcTaskPhase::None;
        npc.state_timer = 1.6f;
        npc.speech_line = "Devolvi o objeto ao lugar certinho.";
        return;
    }

    choose_next_goal(npc, scene, slots, bus, sim_time);
}

void NpcSystem::resolve_solid_collisions(NpcAgent& npc, const WorldScene& scene) {
    if (npc.seated || npc.lying) return;
    for (const auto& e : scene.entities) {
        if (!e.solid) continue;
        // `stairs_top` (Elevated_Deck h=1.25m) is ONLY walkable once NPC climbed near its top
        // (checked below via `b.max.y <= npc.position.y + 0.42f`) — never let ground-level NPCs enter from the side!
        if (e.tag == "ground" || e.tag == "road" || e.tag == "sidewalk" ||
            e.tag == "stairs" || e.tag == "ramp") continue;
        if (e.kind == EntityKind::Ramp) continue;
        if (e.kind == EntityKind::Door && e.state_open) continue;

        AABB b = e.world_aabb();
        if (b.max.y <= npc.position.y + 0.42f || b.min.y >= npc.position.y + 1.85f) continue;

        float closest_x = clampf(npc.position.x, b.min.x, b.max.x);
        float closest_z = clampf(npc.position.z, b.min.z, b.max.z);
        float dx = npc.position.x - closest_x;
        float dz = npc.position.z - closest_z;
        float dist_sq = dx * dx + dz * dz;
        float min_r = npc.radius + 0.04f;
        if (dist_sq < min_r * min_r) {
            if (dist_sq > 1e-6f) {
                float d = std::sqrt(dist_sq);
                float push = min_r - d;
                npc.position.x += (dx / d) * push;
                npc.position.z += (dz / d) * push;
            } else {
                float pL = npc.position.x - b.min.x;
                float pR = b.max.x - npc.position.x;
                float pB = npc.position.z - b.min.z;
                float pF = b.max.z - npc.position.z;
                float m = std::min({pL, pR, pB, pF});
                if (m == pL) npc.position.x = b.min.x - min_r;
                else if (m == pR) npc.position.x = b.max.x + min_r;
                else if (m == pB) npc.position.z = b.min.z - min_r;
                else npc.position.z = b.max.z + min_r;
            }
        }
    }
    npc.position.x = clampf(npc.position.x, -18.3f, 18.3f);
    npc.position.z = clampf(npc.position.z, -18.3f, 18.3f);
}

void NpcSystem::resolve_ground_elevation(NpcAgent& npc, const WorldScene& scene, float dt) {
    if (npc.seated || npc.lying) return;
    float target_y = 0.0f;
    for (const auto& e : scene.entities) {
        AABB b = e.world_aabb();
        const float pad = 0.22f;
        if (npc.position.x < b.min.x - pad || npc.position.x > b.max.x + pad ||
            npc.position.z < b.min.z - pad || npc.position.z > b.max.z + pad) continue;

        if (e.kind == EntityKind::Ramp) {
            target_y = std::max(target_y, e.ramp_height_at(npc.position.x, npc.position.z));
        } else if (e.solid && (e.tag == "sidewalk" || e.tag == "road" ||
                               e.tag == "stairs" || e.tag == "stairs_top" || e.tag == "climb_pad")) {
            // Smoothly step up stairs/sidewalks/decks (up to 0.50m step delta so NPC climbs every step cleanly!)
            if (b.max.y <= npc.position.y + 0.55f) {
                target_y = std::max(target_y, b.max.y);
            }
        }
    }
    // Smooth vertical stepping (no jarring pop when walking up stairs, instant enough for ramp tests)
    const float diff = target_y - npc.position.y;
    if (std::fabs(diff) < 0.02f || dt <= 0.0f) {
        npc.position.y = target_y;
    } else if (diff > 0.0f) {
        // Ascending ramp/stairs: snap immediately onto ramp surface so elevation stays above slope
        npc.position.y = target_y;
    } else {
        npc.position.y += diff * std::min(1.0f, dt * 16.0f);
    }
}

void NpcSystem::step(
    WorldScene& scene,
    const Vec3& player_pos,
    float dt,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time
) {
    dt = clampf(dt, 0.001f, 0.05f);
    if (slots) slots->expire_stale(sim_time);

    const Entity* radio = scene.find_by_entity_id("radio_01");
    const bool radio_on = (radio != nullptr && radio->state_open);

    for (auto& npc : agents_) {
        npc.social_cooldown = std::max(0.0f, npc.social_cooldown - dt);
        npc.player_greet_cooldown = std::max(0.0f, npc.player_greet_cooldown - dt);
        npc.wave_timer = std::max(0.0f, npc.wave_timer - dt);
        npc.reach_timer = std::max(0.0f, npc.reach_timer - dt);
        npc.radio_reaction_cd = std::max(0.0f, npc.radio_reaction_cd - dt);
        npc.state_timer -= dt;

        // World Senses: Hearing music from Radio_01 improves comfort & mood!
        if (radio_on && radio && (radio->position - npc.position).length() < 13.5f) {
            npc.needs.comfort = std::min(100.0f, npc.needs.comfort + 2.2f * dt);
        } else {
            npc.needs.comfort = std::max(15.0f, npc.needs.comfort - 0.35f * dt);
        }

        // Needs evolution
        if (npc.lying) {
            npc.needs.energy = std::min(100.0f, npc.needs.energy + 9.5f * dt);
            npc.needs.comfort = std::min(100.0f, npc.needs.comfort + 3.0f * dt);
        } else if (npc.seated) {
            npc.needs.energy = std::min(100.0f, npc.needs.energy + 5.5f * dt);
        } else if (npc.state == NpcState::Walking) {
            npc.needs.energy = std::max(5.0f, npc.needs.energy - 0.75f * dt);
            npc.needs.curiosity = std::min(100.0f, npc.needs.curiosity + 0.35f * dt);
        }
        if (npc.state == NpcState::Socializing) {
            npc.needs.social = std::min(100.0f, npc.needs.social + 7.0f * dt);
        } else {
            npc.needs.social = std::max(10.0f, npc.needs.social - 0.3f * dt);
        }
        npc.needs.curiosity = std::max(10.0f, npc.needs.curiosity - 0.45f * dt);
        update_mood(npc, scene);

        // Active graceful posture exit (standing up from chair / getting up from bed):
        // completes continuous stand-up BEFORE walking or starting any new task!
        if (step_posture_transition(npc, scene, slots, bus, sim_time, dt)) {
            continue;
        }

        // Player proximity perception with long cooldown (NO stop-and-go loops!)
        // If NPC is actively walking on a task, they wave & greet IN STRIDE without halting!
        Vec3 to_player{player_pos.x - npc.position.x, 0.0f, player_pos.z - npc.position.z};
        float dist_player = to_player.length();
        if (dist_player < 2.8f && npc.player_greet_cooldown <= 0.0f &&
            !npc.seated && !npc.lying &&
            npc.state != NpcState::UsingObject && npc.state != NpcState::ReactPlayer) {
            npc.player_greet_cooldown = 20.0f;
            npc.wave_timer = 2.6f;
            if (!npc.held_entity_id.empty()) {
                npc.speech_line = "Olá kamba! Estou a levar isto para usar ali.";
            } else if (radio_on) {
                npc.speech_line = "Olá kamba! Estás a curtir o som do rádio?";
            } else {
                npc.speech_line = (npc.id == 1) ? "Olá kamba! Bem-vindo a Cúanda."
                                : (npc.id == 2) ? "Olá! Tudo a correr bem por aqui."
                                                : "Tudo tranquilo aqui no bairro!";
            }
            npc.last_decision_reason = "Perceção: saudação fluida ao jogador";
            if (bus) bus->emit("NPC_GREETED_PLAYER", sim_time, npc.actor_id, "player_001", "{}");

            // Greet once with long 22s cooldown (NO stop-go-stop loops!); if carrying an item, wave IN STRIDE!
            if (npc.held_entity_id.empty()) {
                npc.state = NpcState::ReactPlayer;
                npc.state_timer = 2.4f;
            }
        }

        if (npc.state == NpcState::ReactPlayer) {
            // Smooth inertial braking to zero while turning toward player
            float brake = std::exp(-7.0f * dt);
            npc.velocity.x *= brake;
            npc.velocity.z *= brake;
            npc.accel_fwd *= brake;
            npc.ground_slope *= brake;

            float prev_yaw = npc.yaw;
            float target_yaw = std::atan2(to_player.x, -to_player.z);
            float diff = target_yaw - npc.yaw;
            while (diff >  kPi) diff -= 2.0f * kPi;
            while (diff < -kPi) diff += 2.0f * kPi;
            float max_turn = 4.6f * dt;
            npc.yaw += clampf(diff, -max_turn, max_turn);
            npc.angular_vel = (npc.yaw - prev_yaw) / std::max(0.001f, dt);

            sync_held_item_position(npc, scene);
            if (dist_player > 4.5f || npc.state_timer <= 0.0f) {
                if (!npc.path.empty() && npc.path_index < npc.path.size()) {
                    npc.state = NpcState::Walking;
                    npc.state_timer = 15.0f;
                    npc.stuck_anchor = npc.position;
                    npc.stuck_timer = 0.0f;
                } else {
                    choose_next_goal(npc, scene, slots, bus, sim_time);
                }
            }
            continue;
        }

        // Contextual Socializing between two walking NPCs
        if (npc.state == NpcState::Walking && npc.social_cooldown <= 0.0f && npc.held_entity_id.empty()) {
            for (auto& other : agents_) {
                if (other.id == npc.id || other.state != NpcState::Walking || other.social_cooldown > 0.0f) continue;
                float d = (other.position - npc.position).length();
                if (d < 2.2f && d > 0.45f) {
                    npc.state = NpcState::Socializing;
                    other.state = NpcState::Socializing;
                    npc.social_partner_id = other.id;
                    other.social_partner_id = npc.id;
                    npc.state_timer = 4.2f;
                    other.state_timer = 4.2f;
                    npc.social_cooldown = 28.0f;
                    other.social_cooldown = 28.0f;
                    npc.velocity = {0, 0, 0};
                    other.velocity = {0, 0, 0};
                    npc.task_label = "A conversar com " + other.name;
                    other.task_label = "A conversar com " + npc.name;
                    if (radio_on) {
                        npc.speech_line = "Essa música do rádio dá boa energia!";
                        other.speech_line = "Verdade kamba, anima logo o pátio todo.";
                    } else if (!other.held_entity_id.empty()) {
                        npc.speech_line = "O que estás a levar na mão, " + other.name + "?";
                        other.speech_line = "Estou a usar isto aqui nas tarefas de Cúanda!";
                    } else {
                        npc.speech_line = "Kamba " + other.name + ", tudo firme por Cúanda?";
                        other.speech_line = "Tudo ótimo! A cuidar aqui do espaço.";
                    }
                    if (bus) bus->emit("NPC_SOCIALIZED", sim_time, npc.actor_id, other.actor_id, "{}");
                    break;
                }
            }
        }

        if (npc.state == NpcState::Socializing) {
            float prev_yaw = npc.yaw;
            npc.velocity = {0.0f, 0.0f, 0.0f};
            npc.accel_fwd = 0.0f;
            npc.ground_slope = 0.0f;
            for (const auto& other : agents_) {
                if (other.id == npc.social_partner_id) {
                    Vec3 dir = other.position - npc.position;
                    float target_yaw = std::atan2(dir.x, -dir.z);
                    float diff = target_yaw - npc.yaw;
                    while (diff >  kPi) diff -= 2.0f * kPi;
                    while (diff < -kPi) diff += 2.0f * kPi;
                    npc.yaw += clampf(diff, -5.0f * dt, 5.0f * dt);
                    break;
                }
            }
            npc.angular_vel = (npc.yaw - prev_yaw) / std::max(0.001f, dt);
            sync_held_item_position(npc, scene);
            if (npc.state_timer <= 0.0f) {
                npc.social_partner_id = 0;
                if (!npc.path.empty() && npc.path_index < npc.path.size()) {
                    npc.state = NpcState::Walking;
                    npc.state_timer = 15.0f;
                    npc.stuck_anchor = npc.position;
                    npc.stuck_timer = 0.0f;
                } else {
                    choose_next_goal(npc, scene, slots, bus, sim_time);
                }
            }
            continue;
        }

        // Performing action (sitting, lying, reading note, listening to radio, inspecting chest)
        if (npc.state == NpcState::UsingObject) {
            npc.velocity = {0.0f, 0.0f, 0.0f};
            npc.angular_vel = 0.0f;
            npc.accel_fwd = 0.0f;
            npc.ground_slope = 0.0f;
            sync_held_item_position(npc, scene);
            if (npc.state_timer <= 0.0f) {
                // Stand up / get up GRADUALLY beside the chair/bed (ZERO instant position snap!)
                if (npc.seated || npc.lying) {
                    begin_graceful_posture_exit(npc, scene, bus, sim_time);
                    continue;
                }

                // Clear pending interrupt once critical action beat finishes
                const bool was_interrupt = npc.pending_interrupt;
                const bool must_return = npc.pending_return_item;
                npc.pending_interrupt = false;
                npc.pending_return_item = false;
                npc.pending_interrupt_reason.clear();

                // If holding an item, walk back to return it neatly to its home table!
                if (!npc.held_entity_id.empty() && (must_return || !was_interrupt)) {
                    dispatch_return_item_task(npc, scene);
                    continue;
                }
                if (was_interrupt) {
                    npc.state = NpcState::Idle;
                    npc.state_timer = 0.4f;
                    clear_path(npc);
                    continue;
                }
                choose_next_goal(npc, scene, slots, bus, sim_time);
            }
            continue;
        }

        if (npc.state == NpcState::Idle) {
            float brake = std::exp(-8.0f * dt);
            npc.velocity.x *= brake;
            npc.velocity.z *= brake;
            npc.angular_vel *= brake;
            npc.accel_fwd *= brake;
            npc.ground_slope *= brake;
            sync_held_item_position(npc, scene);
            if (npc.state_timer <= 0.0f) {
                choose_next_goal(npc, scene, slots, bus, sim_time);
            }
            continue;
        }

        // -------------------------------------------------------------------
        // AAA Continuous Pure-Pursuit Path Following + Inertial Gait Physics
        // -------------------------------------------------------------------
        if (npc.path.empty() || npc.path_index >= npc.path.size()) {
            on_arrived_at_waypoint(npc, scene, slots, bus, sim_time);
            continue;
        }
        if (npc.state_timer <= 0.0f) {
            choose_next_goal(npc, scene, slots, bus, sim_time);
            continue;
        }

        // BUG-006: Stuck detection (> 1.5s without making 0.15m progress)
        npc.stuck_timer += dt;
        float progress = (npc.position - npc.stuck_anchor).length();
        if (progress >= 0.15f) {
            npc.stuck_anchor = npc.position;
            npc.stuck_timer = 0.0f;
        } else if (npc.stuck_timer >= 1.5f) {
            npc.stuck_recoveries++;
            npc.stuck_timer = 0.0f;
            npc.stuck_anchor = npc.position;
            if (bus) {
                bus->emit("NPC_STUCK_RECOVERED", sim_time, npc.actor_id, "",
                          "{\"recoveries\":" + std::to_string(npc.stuck_recoveries) + "}");
            }
            choose_next_goal(npc, scene, slots, bus, sim_time);
            continue;
        }

        // Advance intermediate waypoints WITHOUT skipping this physics frame (zero corner stutter!)
        while (npc.path_index + 1 < npc.path.size()) {
            const Vec3& cur_wp = npc.path[npc.path_index];
            const float d_cur = std::hypot(cur_wp.x - npc.position.x, cur_wp.z - npc.position.z);
            if (d_cur < 0.58f) {
                npc.path_index++;
            } else {
                break;
            }
        }

        const Vec3& final_wp = npc.path.back();
        const float dist_to_final = std::hypot(final_wp.x - npc.position.x, final_wp.z - npc.position.z);
        const bool on_last_seg = (npc.path_index + 1 >= npc.path.size());
        if (on_last_seg && dist_to_final < 0.30f) {
            on_arrived_at_waypoint(npc, scene, slots, bus, sim_time);
            continue;
        }

        // Pure-Pursuit Look-Ahead point (0.82m ahead along polyline for wide, organic human turns!)
        Vec3 steer_target = npc.path[npc.path_index];
        {
            const float look_ahead = 0.82f;
            float dx = steer_target.x - npc.position.x;
            float dz = steer_target.z - npc.position.z;
            float seg_d = std::hypot(dx, dz);
            if (!on_last_seg && seg_d < look_ahead) {
                const Vec3& next_wp = npc.path[npc.path_index + 1];
                const float nx = next_wp.x - steer_target.x;
                const float nz = next_wp.z - steer_target.z;
                const float nlen = std::hypot(nx, nz);
                if (nlen > 0.01f) {
                    const float rem = std::min(nlen, look_ahead - seg_d);
                    steer_target.x += (nx / nlen) * rem;
                    steer_target.z += (nz / nlen) * rem;
                }
            }
        }

        Vec3 to_target{steer_target.x - npc.position.x, 0.0f, steer_target.z - npc.position.z};
        float dist = to_target.length();
        Vec3 dir = (dist > 0.001f) ? (to_target * (1.0f / dist)) : Vec3{std::sin(npc.yaw), 0.0f, -std::cos(npc.yaw)};

        // Smooth arrival deceleration on final approach + natural curvature slowdown on tight turns
        float target_spd = npc.walk_speed;
        if (dist_to_final < 1.35f) {
            target_spd *= clampf(0.32f + 0.68f * (dist_to_final / 1.35f), 0.32f, 1.0f);
        }

        // Gentle tangential avoidance around player & other NPCs (never stalls head-on!)
        Vec3 avoid{0.0f, 0.0f, 0.0f};
        auto apply_avoid = [&](const Vec3& obs, float min_dist, float weight) {
            Vec3 away{npc.position.x - obs.x, 0.0f, npc.position.z - obs.z};
            float d = away.length();
            if (d > 0.02f && d < min_dist) {
                float strength = ((min_dist - d) / min_dist) * weight;
                Vec3 n_away = away * (1.0f / d);
                // Add slight right-hand tangential sidestep so two characters pass smoothly instead of deadlocking!
                Vec3 tangent{-n_away.z, 0.0f, n_away.x};
                avoid += (n_away * 0.72f + tangent * 0.55f) * strength;
            }
        };
        apply_avoid(player_pos, 1.15f, 1.25f);
        for (const auto& other : agents_) {
            if (other.id == npc.id) continue;
            apply_avoid(other.position, 1.10f, 1.40f);
        }

        Vec3 desired_dir = dir * target_spd + avoid;
        float desired_spd = desired_dir.length();
        if (desired_spd > npc.walk_speed * 1.08f) {
            desired_dir = desired_dir * ((npc.walk_speed * 1.08f) / desired_spd);
            desired_spd = npc.walk_speed * 1.08f;
        }

        // Turn-rate coupling: align body smoothly toward desired movement direction and slow slightly in sharp turns
        if (desired_spd > 0.08f) {
            float target_yaw = std::atan2(desired_dir.x, -desired_dir.z);
            float diff = target_yaw - npc.yaw;
            while (diff >  kPi) diff -= 2.0f * kPi;
            while (diff < -kPi) diff += 2.0f * kPi;
            const float turn_rate = 4.8f; // smooth human yaw rate (rad/s)
            const float step_yaw = clampf(diff, -turn_rate * dt, turn_rate * dt);
            npc.yaw += step_yaw;
            const float inst_ang = step_yaw / std::max(0.001f, dt);
            npc.angular_vel += (inst_ang - npc.angular_vel) * std::min(1.0f, dt * 10.0f);

            // Reduce speed naturally on tight >60 deg turns so feet never skate sideways!
            const float align = clampf(std::cos(diff), 0.35f, 1.0f);
            desired_dir = desired_dir * align;
        } else {
            npc.angular_vel *= std::exp(-8.0f * dt);
        }

        // Inertial human acceleration & braking (smooth continuous speed curve!)
        const float prev_spd = std::hypot(npc.velocity.x, npc.velocity.z);
        const float steer_rate = (desired_dir.length() > prev_spd) ? 4.4f : 6.2f;
        const float alpha = 1.0f - std::exp(-steer_rate * dt);
        npc.velocity.x += (desired_dir.x - npc.velocity.x) * alpha;
        npc.velocity.z += (desired_dir.z - npc.velocity.z) * alpha;

        const Vec3 old_pos = npc.position;
        npc.position.x += npc.velocity.x * dt;
        npc.position.z += npc.velocity.z * dt;

        resolve_solid_collisions(npc, scene);
        resolve_ground_elevation(npc, scene, dt);

        // Compute true post-collision velocity & ground slope (clamped so depenetration NEVER spikes velocity!)
        float actual_vx = (npc.position.x - old_pos.x) / std::max(0.001f, dt);
        const float actual_vy = (npc.position.y - old_pos.y) / std::max(0.001f, dt);
        float actual_vz = (npc.position.z - old_pos.z) / std::max(0.001f, dt);
        float hspd = std::hypot(actual_vx, actual_vz);
        const float max_phys_spd = npc.walk_speed * 1.25f;
        if (hspd > max_phys_spd) {
            actual_vx *= max_phys_spd / hspd;
            actual_vz *= max_phys_spd / hspd;
            hspd = max_phys_spd;
        }
        npc.velocity.x = actual_vx;
        npc.velocity.y = actual_vy;
        npc.velocity.z = actual_vz;
        const float inst_accel = clampf((hspd - prev_spd) / std::max(0.001f, dt), -4.0f, 4.0f);
        npc.accel_fwd += (inst_accel - npc.accel_fwd) * std::min(1.0f, dt * 8.0f);

        const float inst_slope = (hspd > 0.12f) ? clampf(actual_vy / hspd, -0.55f, 0.55f) : 0.0f;
        npc.ground_slope += (inst_slope - npc.ground_slope) * std::min(1.0f, dt * 8.0f);

        // Stride-calibrated walk phase (matches human leg length: stride ~ 0.62..0.92m per step!)
        if (hspd > 0.06f) {
            const float stride_len = 0.64f + 0.24f * clampf(hspd / 2.2f, 0.0f, 1.0f);
            npc.walk_phase += dt * (kPi * hspd / stride_len);
            if (npc.walk_phase > 2.0f * kPi * 1000.0f) npc.walk_phase -= 2.0f * kPi * 1000.0f;
        }
        update_route_progress(npc);
        sync_held_item_position(npc, scene);
    }

    // Pairwise NPC-to-NPC separation pass (prevents clipping/stacking between standing agents)
    for (size_t i = 0; i < agents_.size(); ++i) {
        if (agents_[i].seated || agents_[i].lying) continue;
        for (size_t j = i + 1; j < agents_.size(); ++j) {
            if (agents_[j].seated || agents_[j].lying) continue;
            const float dx = agents_[j].position.x - agents_[i].position.x;
            const float dz = agents_[j].position.z - agents_[i].position.z;
            const float min_sep = agents_[i].radius + agents_[j].radius + 0.16f;
            const float dist_sq = dx * dx + dz * dz;
            if (dist_sq < min_sep * min_sep) {
                const float dist = std::sqrt(std::max(1e-6f, dist_sq));
                const float nx = (dist > 0.001f) ? (dx / dist) : 1.0f;
                const float nz = (dist > 0.001f) ? (dz / dist) : 0.0f;
                const float push = (min_sep - dist) * 0.5f;
                agents_[i].position.x = clampf(agents_[i].position.x - nx * push, -18.3f, 18.3f);
                agents_[i].position.z = clampf(agents_[i].position.z - nz * push, -18.3f, 18.3f);
                agents_[j].position.x = clampf(agents_[j].position.x + nx * push, -18.3f, 18.3f);
                agents_[j].position.z = clampf(agents_[j].position.z + nz * push, -18.3f, 18.3f);
            }
        }
    }
}

bool NpcSystem::talk_to_npc(
    uint32_t npc_id,
    const Vec3& player_pos,
    std::string& out_reply,
    EventBus* bus,
    double sim_time
) {
    for (auto& npc : agents_) {
        if (npc.id != npc_id) continue;
        const NpcInterruptPolicy policy = classify_interrupt_policy(npc);
        if (policy == NpcInterruptPolicy::GracefulExit) {
            // Respect seated/lying posture: respond politely without teleporting off chair/bed!
            npc.wave_timer = 1.8f;
            npc.needs.social = std::min(100.0f, npc.needs.social + 15.0f);
            out_reply = npc.name + " (" + npc.mood + "): \"" + npc.speech_line + "\"";
            if (bus) bus->emit("NPC_SPOKE", sim_time, npc.actor_id, "player_001", "{\"policy\":\"graceful_keep_posture\"}");
            return true;
        }
        if (policy == NpcInterruptPolicy::FinishCriticalAction) {
            // Let critical interaction complete while acknowledging the player!
            npc.needs.social = std::min(100.0f, npc.needs.social + 15.0f);
            out_reply = npc.name + " (" + npc.mood + "): \"Só um segundo enquanto acabo isto!\"";
            if (bus) bus->emit("NPC_SPOKE", sim_time, npc.actor_id, "player_001", "{\"policy\":\"finish_critical\"}");
            return true;
        }
        Vec3 to_p = player_pos - npc.position;
        npc.yaw = std::atan2(to_p.x, -to_p.z);
        npc.state = NpcState::ReactPlayer;
        npc.state_timer = 5.0f;
        npc.needs.social = std::min(100.0f, npc.needs.social + 15.0f);
        out_reply = npc.name + " (" + npc.mood + "): \"" + npc.speech_line + "\"";
        if (bus) bus->emit("NPC_SPOKE", sim_time, npc.actor_id, "player_001",
                           policy == NpcInterruptPolicy::PreserveHeldItem
                               ? "{\"policy\":\"preserve_held_item\"}"
                               : "{\"policy\":\"immediate\"}");
        return true;
    }
    return false;
}

} // namespace cuanda
