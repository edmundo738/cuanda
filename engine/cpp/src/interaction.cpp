#include "cuanda/interaction.hpp"
#include "cuanda/physics.hpp"

namespace cuanda {

std::string InteractionSystem::describe_prompt(const Entity& target, const SmartObjectRegistry* slots) {
    if (slots && (target.kind == EntityKind::Chair || target.kind == EntityKind::Bed)) {
        const SmartSlot* s = slots->get_slot(target.entity_id);
        if (s && s->state == SlotState::Occupied && s->owner_actor_id != "player_001") {
            return target.name + " (Ocupado por " + s->owner_actor_id + ")";
        }
    }
    switch (target.kind) {
        case EntityKind::Door:
            return target.name + (target.state_open ? " [E: Fechar]" : " [E: Abrir]");
        case EntityKind::Chest:
            return target.name + (target.state_open ? " [E: Fechar baú]" : " [E: Abrir baú]");
        case EntityKind::Radio:
            return target.name + (target.state_open ? " [E: Desligar rádio]" : " [E: Ligar rádio]");
        case EntityKind::Chair:
            return target.name + " [E: Sentar]";
        case EntityKind::Bed:
            return target.name + " [E: Deitar / Descansar]";
        default:
            return target.name + " [E: Examinar]";
    }
}

InteractionResult InteractionSystem::execute(
    PlayerState& player,
    WorldScene& scene,
    Entity& target,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time
) {
    (void)scene;
    InteractionResult res;
    if (!target.interactable) {
        res.code = "NOT_INTERACTABLE";
        return res;
    }

    switch (target.kind) {
        case EntityKind::Door:
            target.state_open = !target.state_open;
            res.ok = true;
            res.code = "SUCCESS";
            res.message = target.name + (target.state_open ? " aberta." : " fechada.");
            if (bus) {
                bus->emit("DOOR_TOGGLED", sim_time, "player_001", target.entity_id,
                          target.state_open ? "{\"open\":true}" : "{\"open\":false}");
            }
            break;

        case EntityKind::Chest:
            target.state_open = !target.state_open;
            res.ok = true;
            res.code = "SUCCESS";
            if (target.state_open && !target.looted) {
                target.looted = true;
                res.bonus_kwanza = 1500;
                res.message = target.interact_text.empty()
                    ? "Baú aberto (+1 500 Kz)!"
                    : target.interact_text;
            } else {
                res.message = target.state_open ? (target.name + " aberto.") : (target.name + " fechado.");
            }
            if (bus) {
                bus->emit("CHEST_TOGGLED", sim_time, "player_001", target.entity_id,
                          target.state_open ? "{\"open\":true}" : "{\"open\":false}");
            }
            break;

        case EntityKind::Radio:
            target.state_open = !target.state_open;
            res.ok = true;
            res.code = "SUCCESS";
            res.message = target.state_open
                ? "Rádio Cúanda FM 98.4 ligado."
                : "Rádio desligado.";
            if (bus) {
                bus->emit("RADIO_TOGGLED", sim_time, "player_001", target.entity_id,
                          target.state_open ? "{\"playing\":true}" : "{\"playing\":false}");
            }
            break;

        case EntityKind::Chair:
            if (slots) {
                ReserveResult rr = slots->occupy_slot(target.entity_id, "player_001");
                if (rr != ReserveResult::Success) {
                    res.ok = false;
                    res.code = "SLOT_OCCUPIED";
                    res.message = target.name + " já está ocupada.";
                    player.last_event = res.message;
                    return res;
                }
            }
            player.exit_stand_pos = player.position;
            player.position = {target.position.x, target.position.y, target.position.z};
            player.velocity = {0.0f, 0.0f, 0.0f};
            player.yaw = target.rotation_y;
            player.posture = PlayerPosture::Sitting;
            player.active_furniture_id = target.id;
            player.grounded = true;
            res.ok = true;
            res.code = "SUCCESS";
            res.message = "Sentado em " + target.name + " (E ou WASD para levantar).";
            if (bus) bus->emit("PLAYER_SAT", sim_time, "player_001", target.entity_id, "{}");
            break;

        case EntityKind::Bed:
            if (slots) {
                ReserveResult rr = slots->occupy_slot(target.entity_id, "player_001");
                if (rr != ReserveResult::Success) {
                    res.ok = false;
                    res.code = "SLOT_OCCUPIED";
                    res.message = target.name + " já está ocupada.";
                    player.last_event = res.message;
                    return res;
                }
            }
            player.exit_stand_pos = player.position;
            player.position = {target.position.x, target.position.y + 0.15f, target.position.z};
            player.velocity = {0.0f, 0.0f, 0.0f};
            player.posture = PlayerPosture::Lying;
            player.active_furniture_id = target.id;
            player.grounded = true;
            res.ok = true;
            res.code = "SUCCESS";
            res.message = "Deitado em " + target.name + " — a recuperar energia (E ou Espaço para levantar).";
            if (bus) bus->emit("PLAYER_LAY_DOWN", sim_time, "player_001", target.entity_id, "{}");
            break;

        case EntityKind::Pickup:
        case EntityKind::GlbModel:
            target.state_open = !target.state_open;
            res.ok = true;
            res.code = "SUCCESS";
            res.message = target.interact_text.empty()
                ? ("Examinou " + target.name + ".")
                : target.interact_text;
            if (bus) bus->emit("PROP_EXAMINED", sim_time, "player_001", target.entity_id, "{}");
            break;

        default:
            res.code = "UNSUPPORTED";
            break;
    }

    if (res.ok) player.last_event = res.message;
    return res;
}

void InteractionSystem::exit_posture(
    PlayerState& player,
    WorldScene& scene,
    SmartObjectRegistry* slots,
    EventBus* bus,
    double sim_time
) {
    if (slots) {
        if (const Entity* f = scene.find_by_id(player.active_furniture_id)) {
            slots->release_slot(f->entity_id, "player_001");
        } else {
            slots->release_all_for_actor("player_001");
        }
    }
    player.position = player.exit_stand_pos;
    player.posture = PlayerPosture::Standing;
    player.active_furniture_id = 0;
    player.velocity = {0.0f, 0.0f, 0.0f};
    player.grounded = true;
    player.last_event = "Levantou-se com estabilidade.";
    if (bus) bus->emit("PLAYER_STOOD_UP", sim_time, "player_001", "", "{}");
}

} // namespace cuanda
