#include "cuanda/event_bus.hpp"

#include <iomanip>
#include <sstream>

namespace cuanda {
namespace {

std::string esc_json(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 4);
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else out.push_back(c);
    }
    return out;
}

} // namespace

uint64_t EventBus::emit(
    const std::string& event_type,
    double sim_time,
    const std::string& source_id,
    const std::string& target_id,
    const std::string& payload_json
) {
    EngineEvent ev;
    ev.event_id = next_id_++;
    ev.event_type = event_type;
    ev.sim_time = sim_time;
    ev.source_id = source_id;
    ev.target_id = target_id;
    ev.payload_json = payload_json.empty() ? "{}" : payload_json;
    history_.push_back(std::move(ev));
    while (history_.size() > kMaxHistory) {
        history_.pop_front();
    }
    return history_.back().event_id;
}

std::vector<EngineEvent> EventBus::since(uint64_t after_event_id, size_t max_count) const {
    std::vector<EngineEvent> out;
    for (const auto& ev : history_) {
        if (ev.event_id > after_event_id) {
            out.push_back(ev);
            if (out.size() >= max_count) break;
        }
    }
    return out;
}

std::string EventBus::history_to_json(uint64_t after_event_id, size_t max_count) const {
    auto list = since(after_event_id, max_count);
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(3);
    ss << "{\"latest_id\":" << latest_id() << ",\"events\":[";
    for (size_t i = 0; i < list.size(); ++i) {
        const auto& e = list[i];
        if (i > 0) ss << ",";
        ss << "{\"event_id\":" << e.event_id
           << ",\"schema_version\":1"
           << ",\"event_type\":\"" << esc_json(e.event_type) << "\""
           << ",\"timestamp\":" << e.sim_time
           << ",\"source_entity_id\":\"" << esc_json(e.source_id) << "\""
           << ",\"target_entity_id\":\"" << esc_json(e.target_id) << "\""
           << ",\"payload\":" << e.payload_json << "}";
    }
    ss << "]}";
    return ss.str();
}

void EventBus::clear() {
    history_.clear();
}

} // namespace cuanda
