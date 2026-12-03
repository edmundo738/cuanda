#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/npc.hpp"
#include "cuanda/physics.hpp"

#include <cstdint>
#include <string>

namespace cuanda {

// Persistent World Snapshot — cleanly separated from transient runtime state (Principle #3).
// Only saves durable gameplay/world fields: player position, Kwanza economy, needs,
// interactable entity open/closed flags (by stable entity_id), and NPC needs.
struct PersistentSaveData {
    int schema_version = 1;
    Vec3 player_pos{0.0f, 0.0f, 8.8f};
    float player_yaw = 0.0f;
    int64_t kwanza_balance = 25000;
    float energy = 100.0f;
    float hunger = 88.0f;
    float hydration = 92.0f;
};

class WorldPersistence {
public:
    static std::string serialize_json(
        const WorldScene& scene,
        const PlayerState& player,
        const NpcSystem& npcs,
        int64_t kwanza_balance,
        float energy,
        float hunger,
        float hydration
    );

    static bool deserialize_json(
        const std::string& json,
        WorldScene& scene,
        PlayerState& player,
        NpcSystem& npcs,
        int64_t& kwanza_balance,
        float& energy,
        float& hunger,
        float& hydration,
        std::string& out_error
    );

    static bool save_to_file(const std::string& path, const std::string& json, std::string& out_error);
    static bool load_from_file(const std::string& path, std::string& out_json, std::string& out_error);
};

} // namespace cuanda
