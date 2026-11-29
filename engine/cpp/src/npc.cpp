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
            // Perimeter margin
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
                // Obstacles occupying player-height space block navigation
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
            // Prevent diagonal corner cutting across solid blocks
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

void NpcSystem::init_test_grounds_npcs(const WorldScene& scene) {
    rebuild_nav(scene);
    agents_.clear();

    NpcAgent mateus;
    mateus.id = 1;
    mateus.name = "Mateus";
    mateus.role = "Morador";
    mateus.shirt_color = {0.82f, 0.42f, 0.22f};
    mateus.pants_color = {0.18f, 0.22f, 0.30f};
    mateus.skin_color  = {0.42f, 0.26f, 0.17f};
    mateus.position    = {4.0f, 0.0f, 5.2f};
    mateus.walk_speed  = 1.65f;
    mateus.speech_line = "Kamba, bom dia!";

    NpcAgent ana;
    ana.id = 2;
    ana.name = "Ana";
    ana.role = "Arquiteta";
    ana.shirt_color = {0.20f, 0.56f, 0.54f};
    ana.pants_color = {0.22f, 0.20f, 0.24f};
    ana.skin_color  = {0.48f, 0.31f, 0.21f};
    ana.position    = {-3.8f, 0.0f, 5.4f};
    ana.walk_speed  = 1.75f;
    ana.speech_line = "A medir as proporções de Cúanda.";

    NpcAgent kito;
    kito.id = 3;
    kito.name = "Kito";
    kito.role = "Vigia";
    kito.shirt_color = {0.28f, 0.34f, 0.48f};
    kito.pants_color = {0.14f, 0.16f, 0.20f};
    kito.skin_color  = {0.36f, 0.22f, 0.14f};
    kito.position    = {0.5f, 0.0f, -6.8f};
    kito.walk_speed  = 1.55f;
    kito.speech_line = "Zona calma por aqui.";

    agents_.push_back(mateus);
    agents_.push_back(ana);
    agents_.push_back(kito);

    for (auto& a : agents_) {
        choose_next_goal(a, scene);
    }
}

void NpcSystem::choose_next_goal(NpcAgent& npc, const WorldScene& scene) {
    npc.seated = false;
    npc.target_entity_id = 0;
    npc.decision_counter++;

    // Gather interactive points of interest + handcrafted patrol anchors
    std::vector<std::pair<Vec3, uint32_t>> candidates;
    for (const auto& e : scene.entities) {
        if (e.kind == EntityKind::Chair || e.kind == EntityKind::Radio ||
            e.kind == EntityKind::Chest || e.kind == EntityKind::Table) {
            Vec3 approach = e.position + Vec3{0.0f, 0.0f, e.size.z * 0.5f + 0.75f};
            candidates.push_back({approach, e.id});
        }
    }
    candidates.push_back({{-2.5f, 0.0f, -7.2f}, 0});
    candidates.push_back({{ 6.5f, 0.0f, -7.2f}, 0});
    candidates.push_back({{ 0.0f, 0.0f,  4.2f}, 0});
    candidates.push_back({{-8.5f, 0.0f,  4.5f}, 0});
    candidates.push_back({{ 8.5f, 0.0f,  4.8f}, 0});

    for (int tries = 0; tries < 6; ++tries) {
        size_t pick = static_cast<size_t>(next_rand()) % candidates.size();
        const auto& c = candidates[pick];
        if ((c.first - npc.position).length() < 1.8f) continue;
        if (nav_.find_path(npc.position, c.first, npc.path)) {
            npc.path_index = 0;
            npc.target_entity_id = c.second;
            npc.state = NpcState::Walking;
            npc.state_timer = 14.0f;
            return;
        }
    }
    npc.state = NpcState::Idle;
    npc.state_timer = 2.0f;
}

void NpcSystem::apply_local_avoidance(
    NpcAgent& npc,
    const WorldScene& scene,
    const PlayerState& player,
    Vec3& desired_vel
) {
    // Separation from player
    Vec3 to_p = {npc.position.x - player.position.x, 0.0f, npc.position.z - player.position.z};
    float dp = to_p.length();
    if (dp > 0.01f && dp < 1.25f) {
        desired_vel += to_p.normalized() * ((1.25f - dp) * 2.2f);
    }

    // Separation from other NPCs
    for (const auto& other : agents_) {
        if (other.id == npc.id) continue;
        Vec3 diff = {npc.position.x - other.position.x, 0.0f, npc.position.z - other.position.z};
        float d = diff.length();
        if (d > 0.01f && d < 1.15f) {
            desired_vel += diff.normalized() * ((1.15f - d) * 2.4f);
        }
    }

    // Soft repulsion from nearby solid walls/furniture
    for (const auto& e : scene.entities) {
        if (!e.solid || e.tag == "ground" || e.tag == "road" || e.tag == "sidewalk") continue;
        if (e.kind == EntityKind::Door && e.state_open) continue;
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

void NpcSystem::step(WorldScene& scene, const PlayerState& player, float dt) {
    dt = clampf(dt, 0.001f, 0.05f);

    static const char* kSocialLines[] = {
        "Kamba, tudo fixe por Cúanda?",
        "Hoje o sol na Marginal está forte!",
        "Este rádio tem um som tranquilo.",
        "A obra aqui no laboratório está a andar bem.",
    };

    for (auto& npc : agents_) {
        npc.social_cooldown = std::max(0.0f, npc.social_cooldown - dt);
        npc.state_timer -= dt;

        // Check proximity reaction to Player (polite pause + look + greeting)
        Vec3 to_player{player.position.x - npc.position.x, 0.0f, player.position.z - npc.position.z};
        float dist_player = to_player.length();
        if (dist_player < 2.8f && npc.state != NpcState::UsingObject && npc.state != NpcState::ReactPlayer) {
            npc.state = NpcState::ReactPlayer;
            npc.state_timer = 3.5f;
            npc.velocity = {0, 0, 0};
            npc.speech_line = (npc.id == 1) ? "Olá kamba! Bem-vindo a Cúanda."
                            : (npc.id == 2) ? "Olá! Os novos móveis já estão prontos."
                                            : "Tudo sob controlo nesta área.";
        }

        if (npc.state == NpcState::ReactPlayer) {
            float target_yaw = std::atan2(to_player.x, -to_player.z);
            float diff = target_yaw - npc.yaw;
            while (diff >  kPi) diff -= 2.0f * kPi;
            while (diff < -kPi) diff += 2.0f * kPi;
            npc.yaw += diff * std::min(1.0f, dt * 6.0f);
            if (dist_player > 4.2f || npc.state_timer <= 0.0f) {
                choose_next_goal(npc, scene);
            }
            continue;
        }

        // Check NPC-to-NPC social encounter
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

                    other.state = NpcState::Socializing;
                    other.social_partner_id = npc.id;
                    other.state_timer = 4.2f;
                    other.social_cooldown = 16.0f;
                    other.speech_line = "Tudo ótimo! A explorar o espaço.";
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
                choose_next_goal(npc, scene);
            }
            continue;
        }

        if (npc.state == NpcState::UsingObject) {
            npc.velocity = {0, 0, 0};
            if (npc.state_timer <= 0.0f) {
                npc.seated = false;
                choose_next_goal(npc, scene);
            }
            continue;
        }

        if (npc.state == NpcState::Idle) {
            npc.velocity = {0, 0, 0};
            if (npc.state_timer <= 0.0f) choose_next_goal(npc, scene);
            continue;
        }

        // Walking along A* path
        if (npc.path_index >= npc.path.size() || npc.state_timer <= 0.0f) {
            // Reached destination! Interact with target object if any
            if (npc.target_entity_id != 0) {
                if (Entity* target = scene.find_by_id(npc.target_entity_id)) {
                    npc.state = NpcState::UsingObject;
                    npc.state_timer = 4.5f;
                    if (target->kind == EntityKind::Chair) {
                        npc.seated = true;
                        npc.yaw = target->rotation_y;
                        npc.speech_line = "A descansar na cadeira.";
                    } else if (target->kind == EntityKind::Radio) {
                        target->state_open = true;
                        npc.speech_line = "A ouvir Rádio Cúanda FM.";
                    } else {
                        npc.speech_line = "A observar " + target->name + ".";
                    }
                    continue;
                }
            }
            choose_next_goal(npc, scene);
            continue;
        }

        Vec3 wp = npc.path[npc.path_index];
        Vec3 to_wp{wp.x - npc.position.x, 0.0f, wp.z - npc.position.z};
        float d_wp = to_wp.length();
        if (d_wp < 0.35f) {
            ++npc.path_index;
            continue;
        }

        Vec3 desired = to_wp.normalized() * npc.walk_speed;
        apply_local_avoidance(npc, scene, player, desired);
        float spd = desired.length();
        if (spd > npc.walk_speed * 1.25f) desired = desired * (npc.walk_speed * 1.25f / spd);

        // Smooth velocity steering & rotation (natural movement, never abrupt snapping!)
        float steer = std::min(1.0f, dt * 6.5f);
        npc.velocity.x += (desired.x - npc.velocity.x) * steer;
        npc.velocity.z += (desired.z - npc.velocity.z) * steer;

        Vec3 next_p = npc.position + npc.velocity * dt;
        // Clamp to arena bounds
        next_p.x = clampf(next_p.x, -18.2f, 18.2f);
        next_p.z = clampf(next_p.z, -18.2f, 18.2f);
        npc.position = next_p;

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
}

bool NpcSystem::talk_to_npc(uint32_t npc_id, const PlayerState& player, std::string& out_reply) {
    for (auto& npc : agents_) {
        if (npc.id != npc_id) continue;
        Vec3 to_p = player.position - npc.position;
        npc.yaw = std::atan2(to_p.x, -to_p.z);
        npc.state = NpcState::ReactPlayer;
        npc.state_timer = 5.0f;
        out_reply = npc.name + ": \"Tudo firme, kamba? Se quiseres testar a zona doméstica, podes sentar, ligar o rádio ou abrir o baú!\"";
        npc.speech_line = "Tudo firme, kamba!";
        return true;
    }
    return false;
}

} // namespace cuanda
