#include "cuanda/smart_object.hpp"

#include <iomanip>
#include <sstream>

namespace cuanda {

void SmartObjectRegistry::register_object(const std::string& object_id) {
    if (slots_.find(object_id) == slots_.end()) {
        SmartSlot s;
        s.object_id = object_id;
        s.slot_id = "primary";
        s.state = SlotState::Free;
        slots_[object_id] = std::move(s);
    }
}

void SmartObjectRegistry::clear() {
    slots_.clear();
}

ReserveResult SmartObjectRegistry::reserve_slot(
    const std::string& object_id,
    const std::string& actor_id,
    double sim_time,
    double ttl_seconds
) {
    auto it = slots_.find(object_id);
    if (it == slots_.end()) return ReserveResult::ObjectNotFound;
    SmartSlot& s = it->second;
    if (s.state == SlotState::Disabled) return ReserveResult::SlotDisabled;

    // Auto-expire stale reservation if TTL elapsed
    if (s.state == SlotState::Reserved && s.expires_at > 0.0 && sim_time >= s.expires_at) {
        s.state = SlotState::Free;
        s.owner_actor_id.clear();
        s.expires_at = 0.0;
    }

    if (s.state == SlotState::Occupied) {
        return (s.owner_actor_id == actor_id) ? ReserveResult::Success : ReserveResult::SlotOccupied;
    }
    if (s.state == SlotState::Reserved) {
        if (s.owner_actor_id == actor_id) {
            s.expires_at = sim_time + ttl_seconds;
            return ReserveResult::Success;
        }
        return ReserveResult::AlreadyReserved;
    }

    s.state = SlotState::Reserved;
    s.owner_actor_id = actor_id;
    s.expires_at = sim_time + ttl_seconds;
    return ReserveResult::Success;
}

ReserveResult SmartObjectRegistry::occupy_slot(
    const std::string& object_id,
    const std::string& actor_id
) {
    auto it = slots_.find(object_id);
    if (it == slots_.end()) return ReserveResult::ObjectNotFound;
    SmartSlot& s = it->second;
    if (s.state == SlotState::Disabled) return ReserveResult::SlotDisabled;
    if ((s.state == SlotState::Reserved || s.state == SlotState::Occupied) &&
        s.owner_actor_id != actor_id) {
        return ReserveResult::SlotOccupied;
    }
    s.state = SlotState::Occupied;
    s.owner_actor_id = actor_id;
    s.expires_at = 0.0;
    return ReserveResult::Success;
}

bool SmartObjectRegistry::release_slot(const std::string& object_id, const std::string& actor_id) {
    auto it = slots_.find(object_id);
    if (it == slots_.end()) return false;
    SmartSlot& s = it->second;
    if (s.owner_actor_id != actor_id && !actor_id.empty()) return false;
    s.state = SlotState::Free;
    s.owner_actor_id.clear();
    s.expires_at = 0.0;
    return true;
}

void SmartObjectRegistry::release_all_for_actor(const std::string& actor_id) {
    for (auto& kv : slots_) {
        if (kv.second.owner_actor_id == actor_id) {
            kv.second.state = SlotState::Free;
            kv.second.owner_actor_id.clear();
            kv.second.expires_at = 0.0;
        }
    }
}

void SmartObjectRegistry::expire_stale(double sim_time) {
    for (auto& kv : slots_) {
        auto& s = kv.second;
        if (s.state == SlotState::Reserved && s.expires_at > 0.0 && sim_time >= s.expires_at) {
            s.state = SlotState::Free;
            s.owner_actor_id.clear();
            s.expires_at = 0.0;
        }
    }
}

bool SmartObjectRegistry::is_free(const std::string& object_id) const {
    auto it = slots_.find(object_id);
    return it != slots_.end() && it->second.state == SlotState::Free;
}

const SmartSlot* SmartObjectRegistry::get_slot(const std::string& object_id) const {
    auto it = slots_.find(object_id);
    return it != slots_.end() ? &it->second : nullptr;
}

std::string SmartObjectRegistry::to_json() const {
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(2);
    ss << "{\"slots\":[";
    bool first = true;
    for (const auto& kv : slots_) {
        const auto& s = kv.second;
        if (!first) ss << ",";
        first = false;
        const char* st = s.state == SlotState::Free ? "FREE"
                       : s.state == SlotState::Reserved ? "RESERVED"
                       : s.state == SlotState::Occupied ? "OCCUPIED" : "DISABLED";
        ss << "{\"object_id\":\"" << s.object_id << "\""
           << ",\"slot_id\":\"" << s.slot_id << "\""
           << ",\"state\":\"" << st << "\""
           << ",\"owner_actor_id\":\"" << s.owner_actor_id << "\""
           << ",\"expires_at\":" << s.expires_at << "}";
    }
    ss << "]}";
    return ss.str();
}

} // namespace cuanda
