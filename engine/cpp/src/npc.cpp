#include "cuanda/npc.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <queue>

namespace cuanda {

void NavGrid2D::rebuild_from_scene(const WorldScene& scene, float agent_radius) {
    blocked_.assign(static_cast<size_t>(kCols * kRows), 0u);

    for (int gz = 0; gz < kRows; ++gz) {
        for (int gx = 0; gx < kCols; ++gx) {
            Vec3 w = cell_to_world(gx, gz);
            if (gx <= 1 || gx >= kCols - 2 || gz <= 1 || gz >= kRows - 2) {
                blocked_[static_cast<size_t>(gz * kCols + gx)] = 1u;
                continue;
            }
            for (const auto& e : scene.entities) {
                if (!e.solid) continue;
                if (e.tag == "ground" || e.tag == "road" || e.tag == "sidewalk") continue;
                if (e.kind == EntityKind::Door && e.state_open) continue;
                if (e.kind == EntityKind::Ramp) continue;
                AABB b = e.world_aabb();
                if (b.max.y <= 0.16f || b.min.y >= 1.85f) continue;
                if (w.x + agent_radius > b.min.x && w.x - agent_radius < b.max.x &&
                    w.z + agent_radius > b.min.z && w.z - agent_radius < b.max.z) {
                    blocked_[static_cast<size_t>(gz * kCols + gx)] = 1u;
                    break;
                }
            }
        }
    }
}

bool NavGrid2D::is_walkable(int gx, int gz) const {
    if (gx < 0 || gx >= kCols || gz < 0 || gz >= kRows) return false;
    if (blocked_.empty()) return true;
    return blocked_[static_cast<size_t>(gz * kCols + gx)] == 0u;
}

bool NavGrid2D::world_to_cell(float wx, float wz, int& out_gx, int& out_gz) const {
    out_gx = static_cast<int>(std::floor((wx - kMinX) / kCellSize));
    out_gz = static_cast<int>(std::floor((wz - kMinZ) / kCellSize));
    return (out_gx >= 0 && out_gx < kCols && out_gz >= 0 && out_gz < kRows);
}

Vec3 NavGrid2D::cell_to_world(int gx, int gz) const {
    return {
        kMinX + (static_cast<float>(gx) + 0.5f) * kCellSize,
        0.0f,
        kMinZ + (static_cast<float>(gz) + 0.5f) * kCellSize,
    };
}

bool NavGrid2D::find_path(
    const Vec3& start,
    const Vec3& goal,
    std::vector<Vec3>& out_waypoints
) const {
    out_waypoints.clear();
    int sx = 0, sz = 0, gx = 0, gz = 0;
    if (!world_to_cell(start.x, start.z, sx, sz) || !world_to_cell(goal.x, goal.z, gx, gz)) {
        return false;
    }

    auto find_nearest_free = [&](int& cx, int& cz) {
        if (is_walkable(cx, cz)) return true;
        for (int r = 1; r <= 6; ++r) {
            for (int dz = -r; dz <= r; ++dz) {
                for (int dx = -r; dx <= r; ++dx) {
                    if (is_walkable(cx + dx, cz + dz)) {
                        cx += dx; cz += dz;
                        return true;
                    }
                }
            }
        }
        return false;
    };

    if (!find_nearest_free(sx, sz) || !find_nearest_free(gx, gz)) return false;

    const int N = kCols * kRows;
    std::vector<float> g_score(static_cast<size_t>(N), std::numeric_limits<float>::infinity());
    std::vector<int> came_from(static_cast<size_t>(N), -1);
    std::vector<uint8_t> closed(static_cast<size_t>(N), 0u);

    auto idx = [](int x, int z) { return z * kCols + x; };
    auto heur = [](int x0, int z0, int x1, int z1) {
        return std::hypot(static_cast<float>(x1 - x0), static_cast<float>(z1 - z0));
    };

    struct Node {
        float f;
        int id;
        bool operator>(const Node& o) const { return f > o.f; }
    };
    std::priority_queue<Node, std::vector<Node>, std::greater<Node>> open;

    int start_id = idx(sx, sz);
    int goal_id = idx(gx, gz);
    g_score[static_cast<size_t>(start_id)] = 0.0f;
    open.push({heur(sx, sz, gx, gz), start_id});

    static constexpr int kDirs[8][2] = {
        {1, 0}, {-1, 0}, {0, 1}, {0, -1},
        {1, 1}, {1, -1}, {-1, 1}, {-1, -1}
    };

    bool found = false;
    while (!open.empty()) {
        int cur = open.top().id;
        open.pop();
        if (closed[static_cast<size_t>(cur)]) continue;
        closed[static_cast<size_t>(cur)] = 1u;
        if (cur == goal_id) { found = true; break; }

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
            float step_cost = (d < 4) ? 1.0f : 1.4142135f;
            float tentative = g_score[static_cast<size_t>(cur)] + step_cost;
            if (tentative < g_score[static_cast<size_t>(nid)]) {
                came_from[static_cast<size_t>(nid)] = cur;
                g_score[static_cast<size_t>(nid)] = tentative;
                open.push({tentative + heur(nx, nz, gx, gz), nid});
            }
        }
    }

    if (!found) return false;

    std::vector<Vec3> rev;
    int c = goal_id;
    while (c != -1 && c != start_id) {
        rev.push_back(cell_to_world(c % kCols, c / kCols));
        c = came_from[static_cast<size_t>(c)];
    }
    std::reverse(rev.begin(), rev.end());
    out_waypoints = std::move(rev);
    return !out_waypoints.empty();
}

uint32_t NpcSystem::next_rand() {
    rng_state_ ^= rng_state_ << 13;
    rng_state_ ^= rng_state_ >> 17;
    rng_state_ ^= rng_state_ << 5;
    return rng_state_;
}

void NpcSystem::rebuild_nav(const WorldScene& scene) {
    nav_.rebuild_from_scene(scene, 0.38f);
}

void NpcSystem::init_test_grounds_npcs(const WorldScene& scene, SmartObjectRegistry* slots) {
    rebuild_nav(scene);
    agents_.clear();

    NpcAgent mateus;
    mateus.id = 1;
    mateus.actor_id = "npc_mateus";
    mateus.name = "Mateus";
    mateus.role = "Morador";
    mateus.shirt_color = {0.82f, 0.42f, 0.22f};
    mateus.pants_color = {0.18f, 0.22f, 0.30f};
    mateus.skin_color  = {0.42f, 0.26f, 0.17f};
    mateus.position    = {4.0f, 0.0f, 5.2f};
    mateus.walk_speed  = 1.65f;
    mateus.needs       = {72.0f, 55.0f, 62.0f};
    mateus.personality = {0.85f, 0.80f, 0.65f};
    mateus.speech_line = "Kamba, bom dia!";

    NpcAgent ana;
    ana.id = 2;
    ana.actor_id = "npc_ana";
    ana.name = "Ana";
    ana.role = "Arquiteta";
    ana.shirt_color = {0.20f, 0.56f, 0.54f};
    ana.pants_color = {0.22f, 0.20f, 0.24f};
    ana.skin_color  = {0.48f, 0.31f, 0.21f};
    ana.position    = {-3.8f, 0.0f, 5.4f};
    ana.walk_speed  = 1.75f;
    ana.needs       = {84.0f, 70.0f, 40.0f};
    ana.personality = {0.72f, 0.62f, 0.82f};
    ana.speech_line = "A medir as proporções de Cúanda.";

    NpcAgent kito;
    kito.id = 3;
    kito.actor_id = "npc_kito";
    kito.name = "Kito";
    kito.role = "Vigia";
    kito.shirt_color = {0.28f, 0.34f, 0.48f};
    kito.pants_color = {0.14f, 0.16f, 0.20f};
    kito.skin_color  = {0.36f, 0.22f, 0.14f};
    kito.position    = {0.5f, 0.0f, -6.8f};
    kito.walk_speed  = 1.55f;
    kito.needs       = {90.0f, 60.0f, 48.0f};
    kito.personality = {0.65f, 0.55f, 0.90f};
    kito.speech_line = "Zona calma por aqui.";

    agents_.push_back(mateus);
    agents_.push_back(ana);
    agents_.push_back(kito);

    for (auto& a : agents_) {
        a.stuck_anchor = a.position;
        choose_next_goal(a, scene, slots, nullptr, 0.0);
    }
}

void NpcSystem::choose_next_goal(
    NpcAgent& npc,
    const WorldScene& scene,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time
) {
    if (slots && !npc.reserved_object_id.empty()) {
        slots->release_slot(npc.reserved_object_id, npc.actor_id);
        npc.reserved_object_id.clear();
    }
    npc.seated = false;
    npc.target_entity_id = 0;
    npc.decision_counter++;

    struct Candidate {
        Vec3 pos;
        uint32_t entity_id;
        std::string object_key;
        float utility;
        std::string reason;
    };
    std::vector<Candidate> cands;

    float need_rest = (100.0f - npc.needs.energy) / 100.0f;
    float need_curiosity = (100.0f - npc.needs.curiosity) / 100.0f;

    for (const auto& e : scene.entities) {
        if (e.kind == EntityKind::Chair) {
            if (slots && !slots->is_free(e.entity_id)) continue; // Atomic check (BUG-005!)
            Vec3 approach = e.position + Vec3{0.0f, 0.0f, e.size.z * 0.5f + 0.72f};
            float u = 0.55f * need_rest + 0.20f * npc.personality.patience + 0.15f;
            cands.push_back({approach, e.id, e.entity_id, u, "Utility: descansar em " + e.name});
        } else if (e.kind == EntityKind::Radio || e.kind == EntityKind::Chest || e.kind == EntityKind::Table) {
            Vec3 approach = e.position + Vec3{0.0f, 0.0f, e.size.z * 0.5f + 0.78f};
            float u = 0.50f * need_curiosity + 0.25f * npc.personality.friendliness;
            cands.push_back({approach, e.id, e.entity_id, u, "Utility: inspecionar " + e.name});
        }
    }

    // Patrol & open-space anchors (including ramp base & roadway)
    static const Vec3 kAnchors[] = {
        {-2.5f, 0.0f, -7.2f}, {6.5f, 0.0f, -7.2f}, {0.5f, 0.0f, 4.0f},
        {-9.2f, 0.0f, 4.5f},  {9.2f, 0.0f, 4.8f},  {-8.5f, 0.0f, 2.1f}
    };
    for (int i = 0; i < 6; ++i) {
        float jitter = static_cast<float>(next_rand() % 100) / 400.0f;
        float u = 0.35f * need_curiosity + 0.20f + jitter;
        cands.push_back({kAnchors[i], 0, "", u, "Utility: patrulhar/explorar bairro"});
    }

    std::sort(cands.begin(), cands.end(), [](const Candidate& a, const Candidate& b) {
        return a.utility > b.utility;
    });

    for (const auto& c : cands) {
        if ((c.pos - npc.position).length() < 1.6f) continue;
        // Reserve chair atomically BEFORE planning/walking (BUG-005!)
        if (slots && !c.object_key.empty() && c.entity_id != 0) {
            const Entity* ent = scene.find_by_id(c.entity_id);
            if (ent && ent->kind == EntityKind::Chair) {
                if (slots->reserve_slot(c.object_key, npc.actor_id, sim_time, 18.0) != ReserveResult::Success) {
                    continue;
                }
                npc.reserved_object_id = c.object_key;
            }
        }
        if (nav_.find_path(npc.position, c.pos, npc.path)) {
            npc.path_index = 0;
            npc.target_entity_id = c.entity_id;
            npc.state = NpcState::Walking;
            npc.state_timer = 15.0f;
            npc.stuck_anchor = npc.position;
            npc.stuck_timer = 0.0f;
            npc.last_decision_reason = c.reason;
            if (bus) {
                bus->emit("NPC_GOAL_SELECTED", sim_time, npc.actor_id, c.object_key,
                          "{\"reason\":\"" + c.reason + "\"}");
            }
            return;
        } else if (slots && !npc.reserved_object_id.empty()) {
            slots->release_slot(npc.reserved_object_id, npc.actor_id);
            npc.reserved_object_id.clear();
        }
    }

    npc.state = NpcState::Idle;
    npc.state_timer = 2.0f;
    npc.last_decision_reason = "Idle: sem rota livre imediata";
}

void NpcSystem::apply_local_avoidance(
    NpcAgent& npc,
    const WorldScene& scene,
    const Vec3& player_pos,
    Vec3& desired_vel
) {
    Vec3 to_p = {npc.position.x - player_pos.x, 0.0f, npc.position.z - player_pos.z};
    float dp = to_p.length();
    if (dp > 0.01f && dp < 1.25f) {
        desired_vel += to_p.normalized() * ((1.25f - dp) * 2.2f);
    }

    for (const auto& other : agents_) {
        if (other.id == npc.id) continue;
        Vec3 diff = {npc.position.x - other.position.x, 0.0f, npc.position.z - other.position.z};
        float d = diff.length();
        if (d > 0.01f && d < 1.15f) {
            desired_vel += diff.normalized() * ((1.15f - d) * 2.4f);
        }
    }

    for (const auto& e : scene.entities) {
        if (!e.solid || e.tag == "ground" || e.tag == "road" || e.tag == "sidewalk") continue;
        if (e.kind == EntityKind::Door && e.state_open) continue;
        if (e.kind == EntityKind::Ramp) continue;
        AABB b = e.world_aabb();
        if (b.max.y <= 0.16f) continue;
        float cx = clampf(npc.position.x, b.min.x, b.max.x);
        float cz = clampf(npc.position.z, b.min.z, b.max.z);
        Vec3 away{npc.position.x - cx, 0.0f, npc.position.z - cz};
        float dist = away.length();
        float margin = npc.radius + 0.18f;
        if (dist > 0.001f && dist < margin) {
            desired_vel += away.normalized() * ((margin - dist) * 4.5f);
        }
    }
}

void NpcSystem::resolve_solid_and_elevation(NpcAgent& npc, const WorldScene& scene) {
    // Hard horizontal AABB push-out so NPCs never clip through solid walls/tables (BUG-006!)
    for (const auto& e : scene.entities) {
        if (!e.solid || e.tag == "ground" || e.tag == "road" || e.tag == "sidewalk") continue;
        if (e.kind == EntityKind::Door && e.state_open) continue;
        if (e.kind == EntityKind::Ramp) continue;
        AABB b = e.world_aabb();
        if (b.max.y <= npc.position.y + 0.16f || b.min.y >= npc.position.y + 1.75f) continue;

        float min_x = npc.position.x - npc.radius, max_x = npc.position.x + npc.radius;
        float min_z = npc.position.z - npc.radius, max_z = npc.position.z + npc.radius;
        if (min_x < b.max.x && max_x > b.min.x && min_z < b.max.z && max_z > b.min.z) {
            float pL = max_x - b.min.x, pR = b.max.x - min_x;
            float pB = max_z - b.min.z, pF = b.max.z - min_z;
            if (std::min(pL, pR) < std::min(pB, pF)) {
                npc.position.x = (pL < pR) ? (b.min.x - npc.radius - 0.004f) : (b.max.x + npc.radius + 0.004f);
            } else {
                npc.position.z = (pB < pF) ? (b.min.z - npc.radius - 0.004f) : (b.max.z + npc.radius + 0.004f);
            }
        }
    }

    // Continuous sloped ramp / floor elevation (NPCs are no longer locked to y = 0!)
    float ground_y = 0.0f;
    for (const auto& e : scene.entities) {
        AABB b = e.world_aabb();
        if (npc.position.x < b.min.x || npc.position.x > b.max.x ||
            npc.position.z < b.min.z || npc.position.z > b.max.z) continue;
        if (e.kind == EntityKind::Ramp) {
            ground_y = std::max(ground_y, e.ramp_height_at(npc.position.x, npc.position.z));
        } else if (e.solid && (e.tag == "sidewalk" || e.tag == "road" || e.tag == "stairs_top")) {
            if (b.max.y <= npc.position.y + 0.45f) ground_y = std::max(ground_y, b.max.y);
        }
    }
    npc.position.y = ground_y;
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

    static const char* kSocialLines[] = {
        "Kamba, tudo fixe por Cúanda?",
        "Hoje o sol na Marginal está forte!",
        "Este rádio tem um som tranquilo.",
        "A obra aqui no laboratório está a andar bem.",
    };

    for (auto& npc : agents_) {
        npc.social_cooldown = std::max(0.0f, npc.social_cooldown - dt);
        npc.state_timer -= dt;

        // Continuous needs evolution (0..100 scale)
        if (npc.seated) {
            npc.needs.energy = std::min(100.0f, npc.needs.energy + 4.5f * dt);
        } else if (npc.state == NpcState::Walking) {
            npc.needs.energy = std::max(0.0f, npc.needs.energy - 0.6f * dt);
            npc.needs.curiosity = std::min(100.0f, npc.needs.curiosity + 0.4f * dt);
        }
        if (npc.state == NpcState::Socializing) {
            npc.needs.social = std::min(100.0f, npc.needs.social + 6.0f * dt);
        } else {
            npc.needs.social = std::max(0.0f, npc.needs.social - 0.25f * dt);
        }
        npc.needs.curiosity = std::max(0.0f, npc.needs.curiosity - 0.35f * dt);

        Vec3 to_player{player_pos.x - npc.position.x, 0.0f, player_pos.z - npc.position.z};
        float dist_player = to_player.length();
        if (dist_player < 2.8f && npc.state != NpcState::UsingObject && npc.state != NpcState::ReactPlayer) {
            npc.state = NpcState::ReactPlayer;
            npc.state_timer = 3.5f;
            npc.velocity = {0, 0, 0};
            npc.speech_line = (npc.id == 1) ? "Olá kamba! Bem-vindo a Cúanda."
                            : (npc.id == 2) ? "Olá! Os novos móveis já estão prontos."
                                            : "Tudo sob controlo nesta área.";
            npc.last_decision_reason = "Perceção: jogador próximo (<2.8m)";
            if (bus) bus->emit("NPC_GREETED_PLAYER", sim_time, npc.actor_id, "player_001", "{}");
        }

        if (npc.state == NpcState::ReactPlayer) {
            float target_yaw = std::atan2(to_player.x, -to_player.z);
            float diff = target_yaw - npc.yaw;
            while (diff >  kPi) diff -= 2.0f * kPi;
            while (diff < -kPi) diff += 2.0f * kPi;
            npc.yaw += diff * std::min(1.0f, dt * 6.0f);
            if (dist_player > 4.2f || npc.state_timer <= 0.0f) {
                choose_next_goal(npc, scene, slots, bus, sim_time);
            }
            continue;
        }

        if (npc.state == NpcState::Walking && npc.social_cooldown <= 0.0f) {
            for (auto& other : agents_) {
                if (other.id == npc.id || other.social_cooldown > 0.0f) continue;
                if (other.state != NpcState::Walking && other.state != NpcState::Idle) continue;
                Vec3 diff = other.position - npc.position;
                if (diff.length() < 2.2f) {
                    npc.state = NpcState::Socializing;
                    npc.social_partner_id = other.id;
                    npc.state_timer = 4.2f;
                    npc.social_cooldown = 16.0f;
                    npc.speech_line = kSocialLines[(npc.decision_counter + other.id) % 4];
                    npc.last_decision_reason = "Social: conversa com " + other.name;

                    other.state = NpcState::Socializing;
                    other.social_partner_id = npc.id;
                    other.state_timer = 4.2f;
                    other.social_cooldown = 16.0f;
                    other.speech_line = "Tudo ótimo! A explorar o espaço.";
                    other.last_decision_reason = "Social: conversa com " + npc.name;

                    if (bus) bus->emit("NPC_SOCIALIZED", sim_time, npc.actor_id, other.actor_id, "{}");
                    break;
                }
            }
        }

        if (npc.state == NpcState::Socializing) {
            npc.velocity = {0, 0, 0};
            for (const auto& other : agents_) {
                if (other.id == npc.social_partner_id) {
                    Vec3 d = other.position - npc.position;
                    npc.yaw = std::atan2(d.x, -d.z);
                    break;
                }
            }
            if (npc.state_timer <= 0.0f) {
                npc.social_partner_id = 0;
                choose_next_goal(npc, scene, slots, bus, sim_time);
            }
            continue;
        }

        if (npc.state == NpcState::UsingObject) {
            npc.velocity = {0, 0, 0};
            if (npc.state_timer <= 0.0f) {
                choose_next_goal(npc, scene, slots, bus, sim_time);
            }
            continue;
        }

        if (npc.state == NpcState::Idle) {
            npc.velocity = {0, 0, 0};
            if (npc.state_timer <= 0.0f) choose_next_goal(npc, scene, slots, bus, sim_time);
            continue;
        }

        // Walking along A* path
        if (npc.path_index >= npc.path.size() || npc.state_timer <= 0.0f) {
            if (npc.target_entity_id != 0) {
                if (Entity* target = scene.find_by_id(npc.target_entity_id)) {
                    npc.state = NpcState::UsingObject;
                    npc.state_timer = 4.8f;
                    if (target->kind == EntityKind::Chair) {
                        bool ok = !slots || (slots->occupy_slot(target->entity_id, npc.actor_id) == ReserveResult::Success);
                        if (ok) {
                            npc.seated = true;
                            npc.position = {target->position.x, target->position.y, target->position.z};
                            npc.yaw = target->rotation_y;
                            npc.speech_line = "A descansar em " + target->name + ".";
                            if (bus) bus->emit("NPC_SEATED", sim_time, npc.actor_id, target->entity_id, "{}");
                        } else {
                            choose_next_goal(npc, scene, slots, bus, sim_time);
                        }
                    } else if (target->kind == EntityKind::Radio) {
                        target->state_open = true;
                        npc.speech_line = "A ouvir Rádio Cúanda FM.";
                        if (bus) bus->emit("RADIO_TOGGLED", sim_time, npc.actor_id, target->entity_id, "{\"playing\":true}");
                    } else {
                        npc.speech_line = "A observar " + target->name + ".";
                    }
                    continue;
                }
            }
            choose_next_goal(npc, scene, slots, bus, sim_time);
            continue;
        }

        // Stuck detection & automatic recovery over 1.5s rolling window (resolves BUG-006!)
        npc.stuck_timer += dt;
        if (npc.stuck_timer >= 1.5f) {
            float moved = std::hypot(npc.position.x - npc.stuck_anchor.x, npc.position.z - npc.stuck_anchor.z);
            npc.stuck_anchor = npc.position;
            npc.stuck_timer = 0.0f;
            if (moved < 0.12f) {
                ++npc.stuck_recoveries;
                // Perpendicular sidestep nudge + immediate alternate goal replan
                float side = (npc.stuck_recoveries % 2 == 0) ? 0.35f : -0.35f;
                npc.position.x = clampf(npc.position.x + std::cos(npc.yaw) * side, -18.2f, 18.2f);
                npc.position.z = clampf(npc.position.z + std::sin(npc.yaw) * side, -18.2f, 18.2f);
                resolve_solid_and_elevation(npc, scene);
                if (bus) {
                    bus->emit("NPC_STUCK_RECOVERED", sim_time, npc.actor_id, "",
                              "{\"recoveries\":" + std::to_string(npc.stuck_recoveries) + "}");
                }
                choose_next_goal(npc, scene, slots, bus, sim_time);
                continue;
            }
        }

        Vec3 wp = npc.path[npc.path_index];
        Vec3 to_wp{wp.x - npc.position.x, 0.0f, wp.z - npc.position.z};
        float d_wp = to_wp.length();
        if (d_wp < 0.35f) {
            ++npc.path_index;
            continue;
        }

        Vec3 desired = to_wp.normalized() * npc.walk_speed;
        apply_local_avoidance(npc, scene, player_pos, desired);
        float spd = desired.length();
        if (spd > npc.walk_speed * 1.25f) desired = desired * (npc.walk_speed * 1.25f / spd);

        float steer = std::min(1.0f, dt * 6.5f);
        npc.velocity.x += (desired.x - npc.velocity.x) * steer;
        npc.velocity.z += (desired.z - npc.velocity.z) * steer;

        npc.position.x = clampf(npc.position.x + npc.velocity.x * dt, -18.2f, 18.2f);
        npc.position.z = clampf(npc.position.z + npc.velocity.z * dt, -18.2f, 18.2f);
        resolve_solid_and_elevation(npc, scene);

        float hspd = std::hypot(npc.velocity.x, npc.velocity.z);
        if (hspd > 0.15f) {
            float target_yaw = std::atan2(npc.velocity.x, -npc.velocity.z);
            float diff = target_yaw - npc.yaw;
            while (diff >  kPi) diff -= 2.0f * kPi;
            while (diff < -kPi) diff += 2.0f * kPi;
            npc.yaw += diff * std::min(1.0f, dt * 8.0f);
            npc.walk_phase += dt * hspd * 4.2f;
        }
    }

    // Pairwise NPC-to-NPC physical separation pass (prevents agents from clipping/stacking)
    for (size_t i = 0; i < agents_.size(); ++i) {
        if (agents_[i].seated) continue;
        for (size_t j = i + 1; j < agents_.size(); ++j) {
            if (agents_[j].seated) continue;
            const float dx = agents_[j].position.x - agents_[i].position.x;
            const float dz = agents_[j].position.z - agents_[i].position.z;
            const float min_sep = agents_[i].radius + agents_[j].radius + 0.16f; // ~0.80m personal space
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
        Vec3 to_p = player_pos - npc.position;
        npc.yaw = std::atan2(to_p.x, -to_p.z);
        npc.state = NpcState::ReactPlayer;
        npc.state_timer = 5.0f;
        npc.needs.social = std::min(100.0f, npc.needs.social + 15.0f);
        out_reply = npc.name + ": \"Tudo firme, kamba? A simulação agora corre toda no núcleo C++20!\"";
        npc.speech_line = "Tudo firme, kamba!";
        if (bus) bus->emit("NPC_SPOKE", sim_time, npc.actor_id, "player_001", "{}");
        return true;
    }
    return false;
}

} // namespace cuanda
