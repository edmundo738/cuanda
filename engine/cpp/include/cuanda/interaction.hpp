#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/event_bus.hpp"
#include "cuanda/smart_object.hpp"
#include <cstdint>
#include <string>

namespace cuanda {

struct PlayerState; // forward decl — InteractionSystem works on PlayerState + WorldScene + SmartObjectRegistry

struct InteractionResult {
    bool ok = false;
    std::string code = "NO_TARGET"; // SUCCESS, SLOT_OCCUPIED, NO_TARGET, NOT_INTERACTABLE
    std::string message;
    int64_t bonus_kwanza = 0;
};

// Centralized Interaction System decoupled from PhysicsWorld (resolves BUG-007 & BUG-005!)
class InteractionSystem {
public:
    static std::string describe_prompt(const Entity& target, const SmartObjectRegistry* slots = nullptr);

    static InteractionResult execute(
        PlayerState& player,
        WorldScene& scene,
        Entity& target,
        SmartObjectRegistry* slots,
        EventBus* bus,
        double sim_time
    );

    static void exit_posture(
        PlayerState& player,
        WorldScene& scene,
        SmartObjectRegistry* slots,
        EventBus* bus,
        double sim_time
    );
};

} // namespace cuanda
