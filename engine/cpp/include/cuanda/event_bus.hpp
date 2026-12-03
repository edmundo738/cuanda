#pragma once

#include <cstdint>
#include <deque>
#include <string>
#include <vector>

namespace cuanda {

struct EngineEvent {
    uint64_t event_id = 0;
    std::string event_type;
    double sim_time = 0.0;
    std::string source_id;
    std::string target_id;
    std::string payload_json; // valid JSON object string, e.g. "{\"open\":true}"
};

// Centralized Event Bus with bounded ring-buffer history for EAI inspection and client sync.
class EventBus {
public:
    static constexpr size_t kMaxHistory = 512;

    uint64_t emit(
        const std::string& event_type,
        double sim_time,
        const std::string& source_id,
        const std::string& target_id = "",
        const std::string& payload_json = "{}"
    );

    uint64_t latest_id() const { return next_id_ > 1 ? next_id_ - 1 : 0; }
    std::vector<EngineEvent> since(uint64_t after_event_id, size_t max_count = 64) const;
    std::string history_to_json(uint64_t after_event_id = 0, size_t max_count = 64) const;
    void clear();

private:
    uint64_t next_id_ = 1;
    std::deque<EngineEvent> history_;
};

} // namespace cuanda
