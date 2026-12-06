#include "cuanda/physics.hpp"
#include "cuanda/interaction.hpp"

#include <algorithm>
#include <cmath>
#include <limits>

namespace cuanda {

bool PhysicsWorld::strict_aabb_overlap(const AABB& a, const AABB& b) {
    return (a.min.x < b.max.x && a.max.x > b.min.x) &&
           (a.min.y < b.max.y && a.max.y > b.min.y) &&
           (a.min.z < b.max.z && a.max.z > b.min.z);
}

bool PhysicsWorld::is_solid_blocking(const Entity& e) const {
    if (!e.solid) return false;
    if (e.kind == EntityKind::Door && e.state_open) return false;
    if (e.kind == EntityKind::Ramp) return false;
    return true;
}

bool PhysicsWorld::overlaps_solid(
    const AABB& box,
    const WorldScene& scene,
    const Entity** out_hit
) const {
    for (const auto& e : scene.entities) {
        if (!is_solid_blocking(e)) continue;
        if (strict_aabb_overlap(box, e.world_aabb())) {
            if (out_hit) *out_hit = &e;
            return true;
        }
    }
    return false;
}

void PhysicsWorld::depenetrate_horizontal(PlayerState& player, const WorldScene& scene) {
    for (int pass = 0; pass < 2; ++pass) {
        AABB pbox{
            {player.position.x - player.radius, player.position.y + 0.04f,                player.position.z - player.radius},
            {player.position.x + player.radius, player.position.y + player.height - 0.02f, player.position.z + player.radius},
        };
        for (const auto& e : scene.entities) {
            if (!is_solid_blocking(e)) continue;
            AABB eb = e.world_aabb();
            if (!strict_aabb_overlap(pbox, eb)) continue;

            float pen_left  = pbox.max.x - eb.min.x;
            float pen_right = eb.max.x - pbox.min.x;
            float pen_back  = pbox.max.z - eb.min.z;
            float pen_front = eb.max.z - pbox.min.z;

            if (std::min(pen_left, pen_right) < std::min(pen_back, pen_front)) {
                player.position.x = (pen_left < pen_right)
                    ? (eb.min.x - player.radius - kSkinWidth)
                    : (eb.max.x + player.radius + kSkinWidth);
                player.velocity.x = 0.0f;
            } else {
                player.position.z = (pen_back < pen_front)
                    ? (eb.min.z - player.radius - kSkinWidth)
                    : (eb.max.z + player.radius + kSkinWidth);
                player.velocity.z = 0.0f;
            }
            pbox = {
                {player.position.x - player.radius, player.position.y + 0.04f,                player.position.z - player.radius},
                {player.position.x + player.radius, player.position.y + player.height - 0.02f, player.position.z + player.radius},
            };
        }
    }
}

void PhysicsWorld::resolve_horizontal_axis(
    PlayerState& player,
    const WorldScene& scene,
    float delta,
    bool is_x
) {
    if (std::fabs(delta) < 1e-6f) return;

    Vec3 candidate = player.position;
    if (is_x) candidate.x += delta; else candidate.z += delta;

    AABB box{
        {candidate.x - player.radius, candidate.y + 0.03f,                candidate.z - player.radius},
        {candidate.x + player.radius, candidate.y + player.height - 0.02f, candidate.z + player.radius},
    };

    const Entity* hit = nullptr;
    if (!overlaps_solid(box, scene, &hit)) {
        player.position = candidate;
        return;
    }

    if (player.grounded && hit) {
        float step_top = hit->world_aabb().max.y;
        float step_dh = step_top - player.position.y;
        if (step_dh > 0.01f && step_dh <= kStepHeight + 0.005f) {
            AABB elevated{
                {candidate.x - player.radius, step_top + kSkinWidth,    candidate.z - player.radius},
                {candidate.x + player.radius, step_top + player.height, candidate.z + player.radius},
            };
            if (!overlaps_solid(elevated, scene)) {
                float old_y = player.position.y;
                player.position.x = candidate.x;
                player.position.z = candidate.z;
                player.position.y = step_top;
                player.step_smooth_offset = clampf(player.step_smooth_offset + (old_y - step_top), -0.26f, 0.0f);
                return;
            }
        }
    }

    if (is_x) {
        float clamped_x = candidate.x;
        for (const auto& e : scene.entities) {
            if (!is_solid_blocking(e)) continue;
            AABB eb = e.world_aabb();
            AABB test_box{
                {clamped_x - player.radius, player.position.y + 0.03f,                player.position.z - player.radius},
                {clamped_x + player.radius, player.position.y + player.height - 0.02f, player.position.z + player.radius},
            };
            if (strict_aabb_overlap(test_box, eb)) {
                if (delta > 0.0f) clamped_x = std::min(clamped_x, eb.min.x - player.radius - kSkinWidth);
                else              clamped_x = std::max(clamped_x, eb.max.x + player.radius + kSkinWidth);
            }
        }
        player.position.x = clamped_x;
        player.velocity.x = 0.0f;
    } else {
        float clamped_z = candidate.z;
        for (const auto& e : scene.entities) {
            if (!is_solid_blocking(e)) continue;
            AABB eb = e.world_aabb();
            AABB test_box{
                {player.position.x - player.radius, player.position.y + 0.03f,                clamped_z - player.radius},
                {player.position.x + player.radius, player.position.y + player.height - 0.02f, clamped_z + player.radius},
            };
            if (strict_aabb_overlap(test_box, eb)) {
                if (delta > 0.0f) clamped_z = std::min(clamped_z, eb.min.z - player.radius - kSkinWidth);
                else              clamped_z = std::max(clamped_z, eb.max.z + player.radius + kSkinWidth);
            }
        }
        player.position.z = clamped_z;
        player.velocity.z = 0.0f;
    }
}

bool PhysicsWorld::try_start_mantle(PlayerState& player, const WorldScene& scene, const Vec3& wish_dir) {
    Vec3 dir = wish_dir;
    if (dir.length_sq() < 0.01f) dir = {std::sin(player.yaw), 0.0f, -std::cos(player.yaw)};
    else dir = dir.normalized();

    Vec3 probe_pos = player.position + dir * 0.55f;
    AABB probe_box{
        {probe_pos.x - player.radius, player.position.y + 0.12f, probe_pos.z - player.radius},
        {probe_pos.x + player.radius, player.position.y + 1.45f, probe_pos.z + player.radius},
    };

    const Entity* wall = nullptr;
    if (!overlaps_solid(probe_box, scene, &wall) || !wall || !wall->climbable) return false;

    float top_y = wall->world_aabb().max.y;
    float delta_h = top_y - player.position.y;
    if (delta_h <= 0.15f || delta_h > kMaxClimbHeight) return false;

    Vec3 land_pos = {probe_pos.x, top_y + kSkinWidth, probe_pos.z};
    AABB land_box{
        {land_pos.x - player.radius, land_pos.y,                 land_pos.z - player.radius},
        {land_pos.x + player.radius, land_pos.y + player.height, land_pos.z + player.radius},
    };
    if (overlaps_solid(land_box, scene)) return false;

    player.mantle_start = player.position;
    player.mantle_end = land_pos;
    player.mantle_timer = kMantleDuration;
    player.velocity = {0.0f, 0.0f, 0.0f};
    player.grounded = false;
    player.climbing = true;
    player.posture = PlayerPosture::Mantling;
    player.last_event = "A escalar obstáculo: " + wall->name;
    return true;
}

void PhysicsWorld::step(
    PlayerState& player,
    WorldScene& scene,
    const PlayerInput& input,
    float dt,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time,
    int64_t* out_bonus_kz
) {
    dt = clampf(dt, 0.001f, 0.05f);
    player.yaw = input.yaw;
    player.pitch = clampf(input.pitch, -1.45f, 1.45f);

    for (auto& e : scene.entities) {
        if (e.kind == EntityKind::Door || e.kind == EntityKind::Chest) {
            float target_a = e.state_open ? 1.58f : 0.0f;
            e.anim_angle += (target_a - e.anim_angle) * std::min(1.0f, dt * 8.5f);
        }
    }

    player.step_smooth_offset *= std::exp(-18.0f * dt);
    if (std::fabs(player.step_smooth_offset) < 0.0005f) player.step_smooth_offset = 0.0f;

    if (player.posture == PlayerPosture::Sitting || player.posture == PlayerPosture::Lying) {
        bool wants_exit = input.interact || input.jump_pressed ||
                          std::fabs(input.move_forward) > 0.25f || std::fabs(input.move_right) > 0.25f;
        player.focused_entity_id = player.active_furniture_id;
        player.focused_label = (player.posture == PlayerPosture::Sitting)
            ? "[E / WASD: Levantar da cadeira]"
            : "[E / Espaço: Levantar da cama]";
        if (wants_exit) {
            InteractionSystem::exit_posture(player, scene, slots, bus, sim_time);
            depenetrate_horizontal(player, scene);
        }
        return;
    }

    if (player.mantle_timer > 0.0f) {
        player.mantle_timer = std::max(0.0f, player.mantle_timer - dt);
        float t = 1.0f - (player.mantle_timer / kMantleDuration);
        float ease = t * t * (3.0f - 2.0f * t);
        player.position = {
            player.mantle_start.x + (player.mantle_end.x - player.mantle_start.x) * ease,
            player.mantle_start.y + (player.mantle_end.y - player.mantle_start.y) * std::sin(t * kPi * 0.5f),
            player.mantle_start.z + (player.mantle_end.z - player.mantle_start.z) * ease,
        };
        player.climbing = (player.mantle_timer > 0.0f);
        if (!player.climbing) {
            player.position = player.mantle_end;
            player.grounded = true;
            player.posture = PlayerPosture::Standing;
        }
        return;
    }
    player.climbing = false;

    if (player.grounded) player.coyote_timer = kCoyoteTime;
    else player.coyote_timer = std::max(0.0f, player.coyote_timer - dt);

    if (input.jump_pressed) player.jump_buffer_timer = kJumpBufferTime;
    else player.jump_buffer_timer = std::max(0.0f, player.jump_buffer_timer - dt);

    Vec3 forward{std::sin(player.yaw), 0.0f, -std::cos(player.yaw)};
    Vec3 right{std::cos(player.yaw), 0.0f, std::sin(player.yaw)};
    Vec3 wish = forward * input.move_forward + right * input.move_right;
    if (wish.length_sq() > 1.0f) wish = wish.normalized();

    float max_speed = input.sprint ? kSprintSpeed : kWalkSpeed;
    if (player.grounded) {
        if (wish.length_sq() < 0.001f) {
            float drop = std::exp(-kGroundFriction * dt);
            player.velocity.x *= drop;
            player.velocity.z *= drop;
            if (std::fabs(player.velocity.x) < 0.02f) player.velocity.x = 0.0f;
            if (std::fabs(player.velocity.z) < 0.02f) player.velocity.z = 0.0f;
        } else {
            float alpha = 1.0f - std::exp(-(kGroundAccel / max_speed) * dt);
            player.velocity.x += (wish.x * max_speed - player.velocity.x) * alpha;
            player.velocity.z += (wish.z * max_speed - player.velocity.z) * alpha;
        }
    } else {
        player.velocity.x += wish.x * kAirAccel * dt;
        player.velocity.z += wish.z * kAirAccel * dt;
        float hspd = std::hypot(player.velocity.x, player.velocity.z);
        if (hspd > max_speed) {
            float s = max_speed / hspd;
            player.velocity.x *= s;
            player.velocity.z *= s;
        }
    }

    if (player.jump_buffer_timer > 0.0f) {
        if (try_start_mantle(player, scene, wish)) {
            player.jump_buffer_timer = 0.0f;
            player.coyote_timer = 0.0f;
            return;
        }
        if (player.coyote_timer > 0.0f) {
            player.velocity.y = kJumpVelocity;
            player.grounded = false;
            player.coyote_timer = 0.0f;
            player.jump_buffer_timer = 0.0f;
            player.last_event = "Salto executado.";
        }
    }

    player.velocity.y += kGravity * dt;

    resolve_horizontal_axis(player, scene, player.velocity.x * dt, true);
    resolve_horizontal_axis(player, scene, player.velocity.z * dt, false);
    depenetrate_horizontal(player, scene);

    float vr = std::max(0.05f, player.radius - kVertInset);
    float dy = player.velocity.y * dt;
    float next_y = player.position.y + dy;

    AABB v_box{
        {player.position.x - vr, next_y,                 player.position.z - vr},
        {player.position.x + vr, next_y + player.height, player.position.z + vr},
    };

    bool hit_vertical = false;
    float best_floor_y = -std::numeric_limits<float>::infinity();
    float best_ceil_y  =  std::numeric_limits<float>::infinity();

    for (const auto& e : scene.entities) {
        if (!is_solid_blocking(e)) continue;
        AABB eb = e.world_aabb();
        if (!strict_aabb_overlap(v_box, eb)) continue;
        if (dy <= 0.0f) {
            if (eb.max.y <= player.position.y + kStepHeight + 0.05f) {
                best_floor_y = std::max(best_floor_y, eb.max.y);
                hit_vertical = true;
            }
        } else {
            if (eb.min.y >= player.position.y + player.height - 0.15f) {
                best_ceil_y = std::min(best_ceil_y, eb.min.y);
                hit_vertical = true;
            }
        }
    }

    if (hit_vertical && dy <= 0.0f && best_floor_y > -1e20f) {
        player.position.y = best_floor_y;
        player.velocity.y = 0.0f;
        player.grounded = true;
    } else if (hit_vertical && dy > 0.0f && best_ceil_y < 1e20f) {
        player.position.y = best_ceil_y - player.height - kSkinWidth;
        player.velocity.y = 0.0f;
    } else {
        player.position.y = next_y;
        player.grounded = false;
    }

    for (const auto& e : scene.entities) {
        if (e.kind != EntityKind::Ramp) continue;
        AABB rb = e.world_aabb();
        if (player.position.x + vr > rb.min.x && player.position.x - vr < rb.max.x &&
            player.position.z + vr > rb.min.z && player.position.z - vr < rb.max.z) {
            float h_c = e.ramp_height_at(player.position.x, player.position.z);
            float h_n = e.ramp_height_at(player.position.x, clampf(player.position.z - vr, rb.min.z, rb.max.z));
            float h_s = e.ramp_height_at(player.position.x, clampf(player.position.z + vr, rb.min.z, rb.max.z));
            float h_w = e.ramp_height_at(clampf(player.position.x - vr, rb.min.x, rb.max.x), player.position.z);
            float h_e = e.ramp_height_at(clampf(player.position.x + vr, rb.min.x, rb.max.x), player.position.z);
            float surf_y = std::max({h_c, h_n, h_s, h_w, h_e});

            if (hit_vertical && dy <= 0.0f && best_floor_y >= surf_y) continue;
            if (player.velocity.y <= 0.5f &&
                player.position.y <= surf_y + 0.20f &&
                player.position.y >= surf_y - kStepHeight) {
                player.position.y = surf_y;
                player.velocity.y = 0.0f;
                player.grounded = true;
            }
        }
    }

    if (player.position.y < -15.0f) {
        player.position = scene.spawn_pos;
        player.velocity = {0.0f, 0.0f, 0.0f};
        player.last_event = "Respawn automático no ponto inicial.";
    }

    uint32_t focus_id = 0;
    float focus_dist = 0.0f;
    if (raycast_interactable(player, scene, kInteractRange, focus_id, focus_dist)) {
        player.focused_entity_id = focus_id;
        Entity* target = scene.find_by_id(focus_id);
        if (target) {
            player.focused_label = InteractionSystem::describe_prompt(*target, slots);
            if (input.interact) {
                InteractionResult ir = InteractionSystem::execute(player, scene, *target, slots, bus, sim_time);
                if (out_bonus_kz && ir.bonus_kwanza != 0) *out_bonus_kz += ir.bonus_kwanza;
            }
        }
    } else {
        player.focused_entity_id = 0;
        player.focused_label.clear();
    }
}

bool PhysicsWorld::raycast_interactable(
    const PlayerState& player,
    const WorldScene& scene,
    float max_dist,
    uint32_t& out_entity_id,
    float& out_distance
) const {
    Ray ray{player.eye_position(), player.look_dir()};
    float best_t = max_dist;
    uint32_t best_id = 0;

    for (const auto& e : scene.entities) {
        if (!e.interactable) continue;
        AABB eb = e.world_aabb();
        eb.min = eb.min - Vec3{0.08f, 0.08f, 0.08f};
        eb.max = eb.max + Vec3{0.08f, 0.08f, 0.08f};
        float t = ray_intersect_aabb(ray, eb);
        if (t >= 0.0f && t < best_t) {
            best_t = t;
            best_id = e.id;
        }
    }

    if (best_id != 0) {
        out_entity_id = best_id;
        out_distance = best_t;
        return true;
    }
    return false;
}

} // namespace cuanda
