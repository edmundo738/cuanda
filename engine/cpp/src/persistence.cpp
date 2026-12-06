#include "cuanda/persistence.hpp"

#include <algorithm>
#include <fstream>
#include <iomanip>
#include <sstream>

namespace cuanda {
namespace {

float extract_num(const std::string& src, const std::string& key, float fallback, size_t start = 0) {
    const std::string pat = "\"" + key + "\"";
    size_t p = src.find(pat, start);
    if (p == std::string::npos) return fallback;
    p = src.find(':', p + pat.size());
    if (p == std::string::npos) return fallback;
    ++p;
    while (p < src.size() && (src[p] == ' ' || src[p] == '\t')) ++p;
    try { return std::stof(src.substr(p)); }
    catch (...) { return fallback; }
}

int64_t extract_i64(const std::string& src, const std::string& key, int64_t fallback, size_t start = 0) {
    const std::string pat = "\"" + key + "\"";
    size_t p = src.find(pat, start);
    if (p == std::string::npos) return fallback;
    p = src.find(':', p + pat.size());
    if (p == std::string::npos) return fallback;
    ++p;
    while (p < src.size() && (src[p] == ' ' || src[p] == '\t')) ++p;
    try { return std::stoll(src.substr(p)); }
    catch (...) { return fallback; }
}

bool extract_bool(const std::string& src, const std::string& key, bool fallback, size_t start = 0) {
    const std::string pat = "\"" + key + "\"";
    size_t p = src.find(pat, start);
    if (p == std::string::npos) return fallback;
    p = src.find(':', p + pat.size());
    if (p == std::string::npos) return fallback;
    ++p;
    while (p < src.size() && (src[p] == ' ' || src[p] == '\t')) ++p;
    if (src.compare(p, 4, "true") == 0) return true;
    if (src.compare(p, 5, "false") == 0) return false;
    return fallback;
}

} // namespace

std::string WorldPersistence::serialize_json(
    const WorldScene& scene,
    const PlayerState& player,
    const NpcSystem& npcs,
    int64_t kwanza_balance,
    float energy,
    float hunger,
    float hydration
) {
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(4);
    ss << "{"
       << "\"schema_version\":1"
       << ",\"scene\":\"" << scene.name << "\""
       << ",\"player\":{"
       << "\"x\":" << player.position.x
       << ",\"y\":" << player.position.y
       << ",\"z\":" << player.position.z
       << ",\"yaw\":" << player.yaw
       << ",\"kwanza\":" << kwanza_balance
       << ",\"energy\":" << energy
       << ",\"hunger\":" << hunger
       << ",\"hydration\":" << hydration
       << "}"
       << ",\"objects\":{";
    bool first = true;
    for (const auto& e : scene.entities) {
        if (!e.interactable || e.entity_id.empty()) continue;
        if (!first) ss << ",";
        first = false;
        ss << "\"" << e.entity_id << "\":{\"open\":" << (e.state_open ? "true" : "false") << "}";
    }
    ss << "},\"npcs\":{";
    first = true;
    for (const auto& a : npcs.agents()) {
        if (!first) ss << ",";
        first = false;
        ss << "\"" << a.actor_id << "\":{"
           << "\"energy\":" << a.needs.energy
           << ",\"social\":" << a.needs.social
           << ",\"curiosity\":" << a.needs.curiosity << "}";
    }
    ss << "}}";
    return ss.str();
}

bool WorldPersistence::deserialize_json(
    const std::string& json,
    WorldScene& scene,
    PlayerState& player,
    NpcSystem& npcs,
    int64_t& kwanza_balance,
    float& energy,
    float& hunger,
    float& hydration,
    std::string& out_error
) {
    if (json.find("\"schema_version\"") == std::string::npos) {
        out_error = "Invalid save payload: missing schema_version";
        return false;
    }
    size_t p_sec = json.find("\"player\"");
    if (p_sec == std::string::npos) {
        out_error = "Invalid save payload: missing player section";
        return false;
    }

    const float px = extract_num(json, "x", player.position.x, p_sec);
    const float py = extract_num(json, "y", player.position.y, p_sec);
    const float pz = extract_num(json, "z", player.position.z, p_sec);
    if (px >= -19.5f && px <= 19.5f && pz >= -19.5f && pz <= 19.5f && py >= -0.2f && py <= 12.0f) {
        player.position = {px, py, pz};
    }
    player.yaw = extract_num(json, "yaw", player.yaw, p_sec);
    kwanza_balance = extract_i64(json, "kwanza", kwanza_balance, p_sec);
    energy    = std::clamp(extract_num(json, "energy", energy, p_sec), 0.0f, 100.0f);
    hunger    = std::clamp(extract_num(json, "hunger", hunger, p_sec), 0.0f, 100.0f);
    hydration = std::clamp(extract_num(json, "hydration", hydration, p_sec), 0.0f, 100.0f);

    size_t obj_sec = json.find("\"objects\"");
    if (obj_sec != std::string::npos) {
        for (auto& e : scene.entities) {
            if (!e.interactable || e.entity_id.empty()) continue;
            size_t ep = json.find("\"" + e.entity_id + "\"", obj_sec);
            if (ep != std::string::npos) {
                e.state_open = extract_bool(json, "open", e.state_open, ep);
            }
        }
    }

    size_t npc_sec = json.find("\"npcs\"");
    if (npc_sec != std::string::npos) {
        for (auto& a : npcs.agents_mut()) {
            size_t ap = json.find("\"" + a.actor_id + "\"", npc_sec);
            if (ap != std::string::npos) {
                a.needs.energy    = std::clamp(extract_num(json, "energy", a.needs.energy, ap), 0.0f, 100.0f);
                a.needs.social    = std::clamp(extract_num(json, "social", a.needs.social, ap), 0.0f, 100.0f);
                a.needs.curiosity = std::clamp(extract_num(json, "curiosity", a.needs.curiosity, ap), 0.0f, 100.0f);
            }
        }
    }

    return true;
}

bool WorldPersistence::save_to_file(const std::string& path, const std::string& json, std::string& out_error) {
    std::ofstream ofs(path, std::ios::binary);
    if (!ofs) {
        out_error = "Failed to open save file for writing: " + path;
        return false;
    }
    ofs << json;
    return static_cast<bool>(ofs);
}

bool WorldPersistence::load_from_file(const std::string& path, std::string& out_json, std::string& out_error) {
    std::ifstream ifs(path, std::ios::binary);
    if (!ifs) {
        out_error = "Save file not found: " + path;
        return false;
    }
    std::ostringstream ss;
    ss << ifs.rdbuf();
    out_json = ss.str();
    return true;
}

} // namespace cuanda
