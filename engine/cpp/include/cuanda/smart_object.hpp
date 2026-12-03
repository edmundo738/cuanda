#pragma once

#include <cstdint>
#include <map>
#include <string>

namespace cuanda {

enum class SlotState : uint8_t {
    Free = 0,
    Reserved = 1,
    Occupied = 2,
    Disabled = 3,
};

enum class ReserveResult : uint8_t {
    Success = 0,
    ObjectNotFound = 1,
    SlotOccupied = 2,
    SlotDisabled = 3,
    AlreadyReserved = 4,
};

struct SmartSlot {
    std::string object_id;
    std::string slot_id = "primary";
    SlotState state = SlotState::Free;
    std::string owner_actor_id;
    double expires_at = 0.0; // simulation time (0 = no expiration while occupied)
};

// Atomic SmartObject Slot Reservation Registry (eliminates BUG-005 chair race conditions!)
class SmartObjectRegistry {
public:
    void register_object(const std::string& object_id);
    void clear();

    ReserveResult reserve_slot(
        const std::string& object_id,
        const std::string& actor_id,
        double sim_time,
        double ttl_seconds = 18.0
    );

    ReserveResult occupy_slot(
        const std::string& object_id,
        const std::string& actor_id
    );

    bool release_slot(const std::string& object_id, const std::string& actor_id);
    void release_all_for_actor(const std::string& actor_id);
    void expire_stale(double sim_time);

    bool is_free(const std::string& object_id) const;
    const SmartSlot* get_slot(const std::string& object_id) const;
    std::string to_json() const;

private:
    std::map<std::string, SmartSlot> slots_;
};

} // namespace cuanda
