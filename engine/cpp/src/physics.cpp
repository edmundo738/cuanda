#include "cuanda/physics.hpp"

#include <algorithm>
#include <cmath>

namespace cuanda {

bool PhysicsWorld::overlaps_solid(
    const AABB& box,
    const WorldScene& scene,
    const Entity** out_hit
) const {
    for (const auto& e : scene.entities) {
        if (!e.solid) continue;
        if (e.kind == EntityKind::Door && e.state_open) continue;
        if (box.intersects(e.world_aabb())) {
            if (out_hit) *out_hit = &e;
            return true;
        }
    }
    return false;
}

bool PhysicsWorld::try_start_mantle(PlayerState& player, const WorldScene& scene, const Vec3& wish_dir) {
    Vec3 dir = wish_dir;
    if (dir.length_sq() < 0.01f) {
        dir = {std::sin(player.yaw), 0.0f, -std::cos(player.yaw)};
    } else {
        dir = dir.normalized();
    }

    Vec3 probe_pos = player.position + dir * 0.55f;
    AABB probe_box{
        {probe_pos.x - player.radius, player.position.y + 0.12f, probe_pos.z - player.radius},
        {probe_pos.x + player.radius, player.position.y + 1.45f, probe_pos.z + player.radius},
    };

    const Entity* wall = nullptr;
    if (!overlaps_solid(probe_box, scene, &wall) || !wall || !wall->climbable) {
        return false;
    }

    float top_y = wall->world_aabb().max.y;
    float delta_h = top_y - player.position.y;
    if (delta_h <= 0.15f || delta_h > kMaxClimbHeight) {
        return false;
    }

    Vec3 land_pos = {probe_pos.x, top_y + 0.005f, probe_pos.z};
    AABB land_box{
        {land_pos.x - player.radius, land_pos.y,                 land_pos.z - player.radius},
        {land_pos.x + player.radius, land_pos.y + player.height, land_pos.z + player.radius},
    };
    if (overlaps_solid(land_box, scene)) {
        return false;
    }

    player.mantle_start = player.position;
    player.mantle_end = land_pos;
    player.mantle_timer = kMantleDuration;
    player.velocity = {0.0f, 0.0f, 0.0f};
    player.grounded = false;
    player.climbing = true;
    player.last_event = "A escalar obstáculo: " + wall->name;
    return true;
}

void PhysicsWorld::step(
    PlayerState& player,
    WorldScene& scene,
    const PlayerInput& input,
    float dt
) {
    dt = clampf(dt, 0.001f, 0.05f);
    player.yaw = input.yaw;
    player.pitch = clampf(input.pitch, -1.45f, 1.45f);

    // Smoothly animate hinged doors
    for (auto& e : scene.entities) {
        if (e.kind == EntityKind::Door) {
            float target_a = e.state_open ? 1.57f : 0.0f;
            e.door_angle += (target_a - e.door_angle) * std::min(1.0f, dt * 8.0f);
        }
    }

    // Exponentially damp stair-step camera vertical offset for butter-smooth stair climbing
    player.step_smooth_offset *= std::exp(-16.0f * dt);
    if (std::fabs(player.step_smooth_offset) < 0.001f) player.step_smooth_offset = 0.0f;

    // Active smooth vault/mantle arc
    if (player.mantle_timer > 0.0f) {
        player.mantle_timer = std::max(0.0f, player.mantle_timer - dt);
        float t = 1.0f - (player.mantle_timer / kMantleDuration);
        float ease = t * t * (3.0f - 2.0f * t);
        Vec3 pos{
            player.mantle_start.x + (player.mantle_end.x - player.mantle_start.x) * ease,
            player.mantle_start.y + (player.mantle_end.y - player.mantle_start.y) * std::sin(t * kPi * 0.5f),
            player.mantle_start.z + (player.mantle_end.z - player.mantle_start.z) * ease,
        };
        player.position = pos;
        player.climbing = (player.mantle_timer > 0.0f);
        if (!player.climbing) {
            player.position = player.mantle_end;
            player.grounded = true;
        }
        return;
    }

    player.climbing = false;

    // Update coyote & jump buffer timers
    if (player.grounded) {
        player.coyote_timer = kCoyoteTime;
    } else {
        player.coyote_timer = std::max(0.0f, player.coyote_timer - dt);
    }

    if (input.jump_pressed) {
        player.jump_buffer_timer = kJumpBufferTime;
    } else {
        player.jump_buffer_timer = std::max(0.0f, player.jump_buffer_timer - dt);
    }

    // Wish direction in XZ plane
    Vec3 forward{std::sin(player.yaw), 0.0f, -std::cos(player.yaw)};
    Vec3 right{std::cos(player.yaw), 0.0f, std::sin(player.yaw)};
    Vec3 wish = forward * input.move_forward + right * input.move_right;
    if (wish.length_sq() > 1.0f) wish = wish.normalized();

    float max_speed = input.sprint ? kSprintSpeed : kWalkSpeed;

    // AAA ground friction + smooth acceleration (or lighter air control)
    if (player.grounded) {
        float drop = std::exp(-kGroundFriction * dt);
        if (wish.length_sq() < 0.001f) {
            player.velocity.x *= drop;
            player.velocity.z *= drop;
            if (std::fabs(player.velocity.x) < 0.02f) player.velocity.x = 0.0f;
            if (std::fabs(player.velocity.z) < 0.02f) player.velocity.z = 0.0f;
        } else {
            Vec3 target_v = wish * max_speed;
            float alpha = 1.0f - std::exp(-(kGroundAccel / max_speed) * dt);
            player.velocity.x += (target_v.x - player.velocity.x) * alpha;
            player.velocity.z += (target_v.z - player.velocity.z) * alpha;
        }
    } else {
        player.velocity.x += wish.x * kAirAccel * dt;
        player.velocity.z += wish.z * kAirAccel * dt;
        float hspd = std::hypot(player.velocity.x, player.velocity.z);
        if (hspd > max_speed) {
            float scale = max_speed / hspd;
            player.velocity.x *= scale;
            player.velocity.z *= scale;
        }
    }

    // Buffered jump or ledge mantle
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

    // Apply gravity
    player.velocity.y += kGravity * dt;

    // Horizontal axis-separated sweep with smooth stair step-up
    auto move_axis_horiz = [&](float delta, bool is_x) {
        if (std::fabs(delta) < 1e-6f) return;
        Vec3 candidate = player.position;
        if (is_x) candidate.x += delta; else candidate.z += delta;

        AABB box{
            {candidate.x - player.radius, candidate.y + 0.02f,         candidate.z - player.radius},
            {candidate.x + player.radius, candidate.y + player.height, candidate.z + player.radius},
        };
        if (!overlaps_solid(box, scene)) {
            player.position = candidate;
            return;
        }

        if (player.grounded) {
            Vec3 stepped = candidate;
            stepped.y += kStepHeight;
            AABB step_box{
                {stepped.x - player.radius, stepped.y + 0.02f,         stepped.z - player.radius},
                {stepped.x + player.radius, stepped.y + player.height, stepped.z + player.radius},
            };
            if (!overlaps_solid(step_box, scene)) {
                // Find exact floor height beneath stepped candidate so we don't pop higher than the step
                float best_y = player.position.y;
                for (const auto& e : scene.entities) {
                    if (!e.solid || (e.kind == EntityKind::Door && e.state_open)) continue;
                    AABB eb = e.world_aabb();
                    bool hz = (stepped.x + player.radius > eb.min.x && stepped.x - player.radius < eb.max.x) &&
                              (stepped.z + player.radius > eb.min.z && stepped.z - player.radius < eb.max.z);
                    if (hz && eb.max.y > best_y && eb.max.y <= player.position.y + kStepHeight + 0.01f) {
                        best_y = eb.max.y;
                    }
                }
                float old_y = player.position.y;
                player.position = {stepped.x, best_y, stepped.z};
                player.step_smooth_offset += (old_y - best_y);
                return;
            }
        }
        if (is_x) player.velocity.x = 0.0f; else player.velocity.z = 0.0f;
    };

    move_axis_horiz(player.velocity.x * dt, true);
    move_axis_horiz(player.velocity.z * dt, false);

    // Vertical resolution (Y)
    float dy = player.velocity.y * dt;
    Vec3 next_pos = player.position;
    next_pos.y += dy;
    AABB v_box{
        {next_pos.x - player.radius, next_pos.y,                 next_pos.z - player.radius},
        {next_pos.x + player.radius, next_pos.y + player.height, next_pos.z + player.radius},
    };

    const Entity* hit = nullptr;
    if (overlaps_solid(v_box, scene, &hit) && hit) {
        AABB hb = hit->world_aabb();
        if (dy <= 0.0f) {
            player.position.y = hb.max.y;
            player.velocity.y = 0.0f;
            player.grounded = true;
        } else {
            player.position.y = hb.min.y - player.height - 0.001f;
            player.velocity.y = 0.0f;
        }
    } else {
        player.position.y = next_pos.y;
        player.grounded = false;
    }

    if (player.position.y < -15.0f) {
        player.position = scene.spawn_pos;
        player.velocity = {0.0f, 0.0f, 0.0f};
        player.last_event = "Respawn automático no ponto inicial.";
    }

    // Interaction raycast
    uint32_t focus_id = 0;
    float focus_dist = 0.0f;
    if (raycast_interactable(player, scene, kInteractRange, focus_id, focus_dist)) {
        player.focused_entity_id = focus_id;
        Entity* target = scene.find_by_id(focus_id);
        if (target) {
            player.focused_label = target->name + (target->state_open ? " [E: Fechar]" : " [E: Abrir]");
            if (input.interact && target->kind == EntityKind::Door) {
                target->state_open = !target->state_open;
                player.last_event = target->name + (target->state_open ? " aberta." : " fechada.");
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
        float t = ray_intersect_aabb(ray, e.world_aabb());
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
