#include "cuanda/physics.hpp"

#include <cmath>
#include <limits>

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

bool PhysicsWorld::try_mantle(PlayerState& player, const WorldScene& scene, const Vec3& wish_dir) {
    if (wish_dir.length_sq() < 0.01f) return false;
    Vec3 probe_pos = player.position + wish_dir.normalized() * 0.45f;
    AABB probe_box{
        {probe_pos.x - player.radius, player.position.y + 0.15f, probe_pos.z - player.radius},
        {probe_pos.x + player.radius, player.position.y + 1.35f, probe_pos.z + player.radius},
    };

    const Entity* wall = nullptr;
    if (!overlaps_solid(probe_box, scene, &wall) || !wall || !wall->climbable) {
        return false;
    }

    float top_y = wall->world_aabb().max.y;
    float delta_h = top_y - player.position.y;
    if (delta_h <= 0.1f || delta_h > kMaxClimbHeight) {
        return false;
    }

    // Check clearance on top of the ledge
    Vec3 land_pos = {probe_pos.x, top_y + 0.01f, probe_pos.z};
    AABB land_box{
        {land_pos.x - player.radius, land_pos.y,                 land_pos.z - player.radius},
        {land_pos.x + player.radius, land_pos.y + player.height, land_pos.z + player.radius},
    };
    if (overlaps_solid(land_box, scene)) {
        return false;
    }

    player.position = land_pos;
    player.velocity.y = 0.0f;
    player.grounded = true;
    player.climbing = true;
    player.last_event = "Escalou obstáculo: " + wall->name;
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
    player.climbing = false;

    // Horizontal wish direction from yaw (yaw=0 looks along -Z)
    Vec3 forward{std::sin(player.yaw), 0.0f, -std::cos(player.yaw)};
    Vec3 right{std::cos(player.yaw), 0.0f, std::sin(player.yaw)};
    Vec3 wish = forward * input.move_forward + right * input.move_right;
    if (wish.length_sq() > 1.0f) wish = wish.normalized();

    float speed = input.sprint ? kSprintSpeed : kWalkSpeed;
    player.velocity.x = wish.x * speed;
    player.velocity.z = wish.z * speed;

    // Jump or mantle climbable ledge
    if (input.jump_pressed) {
        if (try_mantle(player, scene, wish)) {
            // Mantled successfully onto ledge
        } else if (player.grounded) {
            player.velocity.y = kJumpVelocity;
            player.grounded = false;
            player.last_event = "Salto executado.";
        }
    }

    // Apply gravity
    player.velocity.y += kGravity * dt;

    // Move X with stair step-up support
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
        // Try auto step-up (stairs)
        if (player.grounded) {
            Vec3 stepped = candidate;
            stepped.y += kStepHeight;
            AABB step_box{
                {stepped.x - player.radius, stepped.y + 0.02f,         stepped.z - player.radius},
                {stepped.x + player.radius, stepped.y + player.height, stepped.z + player.radius},
            };
            if (!overlaps_solid(step_box, scene)) {
                player.position = stepped;
                // Snap back down to exact step surface in vertical pass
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

    // Safety floor clamp so player cannot fall infinitely off test arena
    if (player.position.y < -15.0f) {
        player.position = {0.0f, 0.5f, 6.0f};
        player.velocity = {0.0f, 0.0f, 0.0f};
        player.last_event = "Respawn automático no ponto inicial.";
    }

    // Interaction raycast check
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
