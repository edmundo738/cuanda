#include "cuanda/server.hpp"
#include "cuanda/auditor.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/persistence.hpp"
#include "cuanda/rasterizer.hpp"
#include "cuanda/sics.hpp"
#include "cuanda/texture_baker.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <csignal>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <sstream>

namespace cuanda {
namespace {

std::string json_escape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default: out.push_back(c); break;
        }
    }
    return out;
}

bool read_file_str(const std::string& path, std::string& out) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    std::ostringstream ss;
    ss << f.rdbuf();
    out = ss.str();
    return true;
}

float extract_json_float(const std::string& body, const std::string& key, float fallback) {
    std::string pat = "\"" + key + "\"";
    size_t pos = body.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = body.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    ++pos;
    while (pos < body.size() && (body[pos] == ' ' || body[pos] == '\t')) ++pos;
    try { return std::stof(body.substr(pos)); }
    catch (...) { return fallback; }
}

bool extract_json_bool(const std::string& body, const std::string& key, bool fallback) {
    std::string pat = "\"" + key + "\"";
    size_t pos = body.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = body.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    ++pos;
    while (pos < body.size() && (body[pos] == ' ' || body[pos] == '\t')) ++pos;
    if (body.compare(pos, 4, "true") == 0) return true;
    if (body.compare(pos, 5, "false") == 0) return false;
    return fallback;
}

std::string extract_json_string(const std::string& body, const std::string& key, const std::string& fallback = "") {
    std::string pat = "\"" + key + "\"";
    size_t pos = body.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = body.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    ++pos;
    while (pos < body.size() && (body[pos] == ' ' || body[pos] == '\t' || body[pos] == '\r' || body[pos] == '\n')) ++pos;
    if (pos >= body.size() || body[pos] != '"') return fallback;
    ++pos;
    std::string out;
    while (pos < body.size()) {
        char c = body[pos++];
        if (c == '"') return out;
        if (c == '\\' && pos < body.size()) {
            char e = body[pos++];
            switch (e) {
                case '"': out.push_back('"'); break;
                case '\\': out.push_back('\\'); break;
                case '/': out.push_back('/'); break;
                case 'n': out.push_back('\n'); break;
                case 'r': out.push_back('\r'); break;
                case 't': out.push_back('\t'); break;
                default: out.push_back(e); break;
            }
        } else {
            out.push_back(c);
        }
    }
    return fallback;
}

std::string extract_json_raw_object(const std::string& body, const std::string& key, const std::string& fallback = "") {
    std::string pat = "\"" + key + "\"";
    size_t pos = body.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = body.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    ++pos;
    while (pos < body.size() && (body[pos] == ' ' || body[pos] == '\t' || body[pos] == '\r' || body[pos] == '\n')) ++pos;
    if (pos >= body.size() || (body[pos] != '{' && body[pos] != '[')) return fallback;
    const char open_ch = body[pos];
    const char close_ch = (open_ch == '{') ? '}' : ']';
    int depth = 0;
    bool in_str = false;
    size_t start = pos;
    while (pos < body.size()) {
        char c = body[pos++];
        if (in_str) {
            if (c == '\\' && pos < body.size()) { ++pos; continue; }
            if (c == '"') in_str = false;
            continue;
        }
        if (c == '"') { in_str = true; continue; }
        if (c == open_ch) ++depth;
        else if (c == close_ch) {
            --depth;
            if (depth == 0) return body.substr(start, pos - start);
        }
    }
    return fallback;
}

std::string query_param(const std::string& query, const std::string& key) {
    std::string pat = key + "=";
    size_t pos = 0;
    while (pos < query.size()) {
        size_t amp = query.find('&', pos);
        std::string part = (amp == std::string::npos) ? query.substr(pos) : query.substr(pos, amp - pos);
        if (part.rfind(pat, 0) == 0) return part.substr(pat.size());
        if (amp == std::string::npos) break;
        pos = amp + 1;
    }
    return "";
}

bool is_safe_js_filename(const std::string& name) {
    if (name.size() < 4 || name.size() > 64) return false;
    if (name.substr(name.size() - 3) != ".js") return false;
    for (size_t i = 0; i + 3 < name.size(); ++i) {
        char c = name[i];
        bool ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
        if (!ok) return false;
    }
    return true;
}

bool is_safe_model_filename(const std::string& name) {
    if (name.size() < 5 || name.size() > 96) return false;
    std::string low = name;
    std::transform(low.begin(), low.end(), low.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    bool ext_ok = (low.size() > 4 && (low.substr(low.size() - 4) == ".glb" || low.substr(low.size() - 4) == ".obj")) ||
                  (low.size() > 5 && low.substr(low.size() - 5) == ".gltf");
    if (!ext_ok) return false;
    for (char c : name) {
        bool ok = std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '-' || c == '.';
        if (!ok) return false;
    }
    if (name.find("..") != std::string::npos) return false;
    return true;
}

bool read_file_bytes(const std::string& path, std::vector<uint8_t>& out) {
    std::ifstream f(path, std::ios::binary | std::ios::ate);
    if (!f) return false;
    std::streamsize sz = f.tellg();
    if (sz < 0) return false;
    out.resize(static_cast<size_t>(sz));
    f.seekg(0, std::ios::beg);
    return f.read(reinterpret_cast<char*>(out.data()), sz).good() || sz == 0;
}

bool write_file_bytes(const std::string& path, const void* data, size_t len) {
    std::error_code ec;
    std::filesystem::create_directories(std::filesystem::path(path).parent_path(), ec);
    std::ofstream f(path, std::ios::binary | std::ios::trunc);
    if (!f) return false;
    f.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(len));
    return f.good();
}

void send_all(int fd, const void* data, size_t len) {
    const char* p = static_cast<const char*>(data);
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = ::send(fd, p + sent, len - sent, MSG_NOSIGNAL);
        if (n <= 0) break;
        sent += static_cast<size_t>(n);
    }
}

void send_http(
    int fd,
    int status,
    const std::string& status_text,
    const std::string& content_type,
    const void* data,
    size_t len,
    const std::string& cors_origin,
    const std::string& cache_ctrl = "no-store"
) {
    std::ostringstream hdr;
    hdr << "HTTP/1.1 " << status << " " << status_text << "\r\n"
        << "Content-Type: " << content_type << "\r\n"
        << "Content-Length: " << len << "\r\n"
        << "X-Content-Type-Options: nosniff\r\n"
        << "Cache-Control: " << cache_ctrl << "\r\n";
    if (!cors_origin.empty()) {
        hdr << "Access-Control-Allow-Origin: " << cors_origin << "\r\n"
            << "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
            << "Access-Control-Allow-Headers: Content-Type\r\n";
    }
    hdr << "Connection: close\r\n\r\n";
    std::string h = hdr.str();
    send_all(fd, h.data(), h.size());
    if (len > 0) send_all(fd, data, len);
}

void send_text(int fd, int st, const std::string& st_txt, const std::string& ct,
               const std::string& body, const std::string& cors_origin) {
    send_http(fd, st, st_txt, ct, body.data(), body.size(), cors_origin);
}

} // namespace

EngineServer::EngineServer(const EngineRuntimeConfig& config)
    : config_(config),
      scene_(WorldScene::build_phase0_test_grounds(config.repo_root)),
      obs_store_(config.repo_root + "/sessions") {
    CuandaGameplayState g = cuanda_rust_gameplay_init();
    kwanza_balance_ = g.kwanza_balance;
    energy_ = g.needs.energy;
    hunger_ = g.needs.hunger;
    hydration_ = g.needs.hydration;
    wanted_level_ = g.wanted_level;

    player_.position = scene_.spawn_pos;
    player_.yaw = scene_.spawn_yaw;
    live_input_.yaw = player_.yaw;
    live_input_.pitch = player_.pitch;
    last_input_at_ = std::chrono::steady_clock::now();

    register_scene_slots_locked();
    npcs_.init_test_grounds_npcs(scene_, &slots_);

    // Settle player cleanly on ground
    for (int i = 0; i < 4; ++i) {
        step_simulation_locked(1.0f / 60.0f);
    }
    bus_.emit("SCENE_LOADED", sim_time_, "engine", scene_.name, "{\"authority\":\"cpp20_60hz\"}");
}

EngineServer::~EngineServer() {
    running_.store(false);
    if (sim_thread_.joinable()) sim_thread_.join();
}

void EngineServer::register_scene_slots_locked() {
    slots_.clear();
    for (const auto& e : scene_.entities) {
        if (e.kind == EntityKind::Chair || e.kind == EntityKind::Bed) {
            slots_.register_object(e.entity_id);
        }
    }
}

void EngineServer::step_simulation_locked(float dt) {
    auto t0 = std::chrono::steady_clock::now();
    sim_time_ += dt;

    // Auto-clear stale movement keys if client stopped sending input for > 0.6s
    const auto now = std::chrono::steady_clock::now();
    const double since_input = std::chrono::duration<double>(now - last_input_at_).count();
    PlayerInput step_in = live_input_;
    if (since_input > 0.6) {
        step_in.move_forward = 0.0f;
        step_in.move_right = 0.0f;
        step_in.sprint = false;
    }
    step_in.jump_pressed = latched_jump_;
    step_in.interact = latched_interact_;
    latched_jump_ = false;
    latched_interact_ = false;

    if (latched_stand_) {
        latched_stand_ = false;
        if (player_.posture != PlayerPosture::Standing) {
            InteractionSystem::exit_posture(player_, scene_, &slots_, &bus_, sim_time_);
        }
    }

    // Authoritative C++20 Physics + InteractionSystem + Atomic SmartObjectRegistry!
    physics_.step(player_, scene_, step_in, dt, &slots_, &bus_, sim_time_);

    // Authoritative C++20 NPCs (Utility AI + A* + Atomic Slots + Stuck Recovery + Ramp Elevation!)
    npcs_.step(scene_, player_.position, dt, &slots_, &bus_, sim_time_);

    // Authoritative Rust/C ABI Gameplay needs & economy
    CuandaGameplayState g{kwanza_balance_, wanted_level_, 0, {energy_, hunger_, hydration_, 100.0f, 100.0f}};
    cuanda_rust_gameplay_tick(&g, dt, step_in.sprint ? 1u : 0u);
    if (player_.posture == PlayerPosture::Sitting || player_.posture == PlayerPosture::Lying) {
        g.needs.energy = std::min(100.0f, g.needs.energy + 6.5f * dt);
    }
    energy_ = g.needs.energy;
    hunger_ = g.needs.hunger;
    hydration_ = g.needs.hydration;

    auto t1 = std::chrono::steady_clock::now();
    last_tick_us_ = std::chrono::duration<double, std::micro>(t1 - t0).count();
    ++tick_count_;
}

void EngineServer::sim_loop() {
    using clock = std::chrono::steady_clock;
    constexpr auto kTickPeriod = std::chrono::microseconds(16667); // 60 Hz
    auto next_tick = clock::now();

    while (running_.load()) {
        next_tick += kTickPeriod;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            step_simulation_locked(1.0f / 60.0f);
        }
        auto now = clock::now();
        if (next_tick > now) {
            std::this_thread::sleep_until(next_tick);
        } else {
            next_tick = now;
        }
    }
}

std::string EngineServer::build_scene_json_locked() const {
    AuditReport audit = SceneAuditor::audit(scene_);
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(4);
    ss << "{\"name\":\"" << json_escape(scene_.name) << "\""
       << ",\"engine\":\"Cuanda Engine v0.4 (C++20 Authoritative 60Hz + RHI + Rust ABI v" << cuanda_core_abi_version() << ")\""
       << ",\"visual_style\":\"" << visual_style_name(visual_style_) << "\""
       << ",\"spawn\":[" << scene_.spawn_pos.x << "," << scene_.spawn_pos.y << "," << scene_.spawn_pos.z << "]"
       << ",\"spawn_yaw\":" << scene_.spawn_yaw
       << ",\"audit\":" << audit.to_json()
       << ",\"materials\":[";
    auto mats = TextureBaker::supported_materials();
    for (size_t i = 0; i < mats.size(); ++i) {
        if (i > 0) ss << ",";
        ss << "\"" << mats[i] << "\"";
    }
    ss << "],\"entities\":[";
    for (size_t i = 0; i < scene_.entities.size(); ++i) {
        const auto& e = scene_.entities[i];
        if (i > 0) ss << ",";
        ss << "{\"id\":" << e.id
           << ",\"entity_id\":\"" << json_escape(e.entity_id) << "\""
           << ",\"name\":\"" << json_escape(e.name) << "\""
           << ",\"tag\":\"" << json_escape(e.tag) << "\""
           << ",\"material\":\"" << json_escape(e.material) << "\""
           << ",\"kind\":" << static_cast<int>(e.kind)
           << ",\"pos\":[" << e.position.x << "," << e.position.y << "," << e.position.z << "]"
           << ",\"size\":[" << e.size.x << "," << e.size.y << "," << e.size.z << "]"
           << ",\"color\":[" << e.color.x << "," << e.color.y << "," << e.color.z << "]"
           << ",\"rotation_y\":" << e.rotation_y
           << ",\"glb_scale\":" << e.glb_scale
           << ",\"ramp_dir\":" << e.ramp_dir
           << ",\"solid\":" << (e.solid ? "true" : "false")
           << ",\"climbable\":" << (e.climbable ? "true" : "false")
           << ",\"interactable\":" << (e.interactable ? "true" : "false")
           << ",\"state_open\":" << (e.state_open ? "true" : "false")
           << ",\"interact_text\":\"" << json_escape(e.interact_text) << "\""
           << ",\"mesh_index\":" << e.mesh_index << "}";
    }
    ss << "],\"meshes\":[";
    for (size_t m = 0; m < scene_.meshes.size(); ++m) {
        const auto& mesh = scene_.meshes[m];
        const auto& pm = mesh.material;
        if (m > 0) ss << ",";
        ss << "{\"name\":\"" << json_escape(mesh.name) << "\""
           << ",\"vertex_count\":" << mesh.vertices.size()
           << ",\"triangle_count\":" << (mesh.indices.size() / 3)
           << ",\"pbr\":{"
           << "\"base_color_factor\":[" << pm.base_color.x << "," << pm.base_color.y << "," << pm.base_color.z << "]"
           << ",\"metallic\":" << pm.metallic
           << ",\"roughness\":" << pm.roughness
           << ",\"alpha_mask\":" << (pm.alpha_mask ? "true" : "false")
           << ",\"alpha_cutoff\":" << pm.alpha_cutoff
           << ",\"double_sided\":" << (pm.double_sided ? "true" : "false")
           << ",\"has_base_color_tex\":" << (pm.has_base_color_tex() ? "true" : "false")
           << ",\"base_color_tex_url\":\"" << (pm.has_base_color_tex() ? ("/api/glb-tex/" + std::to_string(m)) : "") << "\""
           << ",\"has_emissive_tex\":" << (pm.has_emissive_tex() ? "true" : "false")
           << ",\"emissive_tex_url\":\"" << (pm.has_emissive_tex() ? ("/api/glb-emissive/" + std::to_string(m)) : "") << "\""
           << "}"
           << ",\"positions\":[";
        for (size_t v = 0; v < mesh.vertices.size(); ++v) {
            if (v > 0) ss << ",";
            ss << mesh.vertices[v].position.x << ","
               << mesh.vertices[v].position.y << ","
               << mesh.vertices[v].position.z;
        }
        ss << "],\"normals\":[";
        for (size_t v = 0; v < mesh.vertices.size(); ++v) {
            if (v > 0) ss << ",";
            ss << mesh.vertices[v].normal.x << ","
               << mesh.vertices[v].normal.y << ","
               << mesh.vertices[v].normal.z;
        }
        ss << "],\"uvs\":[";
        for (size_t v = 0; v < mesh.vertices.size(); ++v) {
            if (v > 0) ss << ",";
            ss << mesh.vertices[v].uv.x << "," << mesh.vertices[v].uv.y;
        }
        ss << "],\"indices\":[";
        for (size_t k = 0; k < mesh.indices.size(); ++k) {
            if (k > 0) ss << ",";
            ss << mesh.indices[k];
        }
        ss << "]}";
    }
    ss << "],\"npcs\":[";
    const auto& agents = npcs_.agents();
    for (size_t i = 0; i < agents.size(); ++i) {
        const auto& a = agents[i];
        if (i > 0) ss << ",";
        ss << "{\"id\":" << a.id
           << ",\"actor_id\":\"" << json_escape(a.actor_id) << "\""
           << ",\"name\":\"" << json_escape(a.name) << "\""
           << ",\"role\":\"" << json_escape(a.role) << "\""
           << ",\"pos\":[" << a.position.x << "," << a.position.y << "," << a.position.z << "]"
           << ",\"vel\":[" << a.velocity.x << "," << a.velocity.y << "," << a.velocity.z << "]"
           << ",\"yaw\":" << a.yaw
           << ",\"walk_speed\":" << a.walk_speed
           << ",\"max_catchup_speed\":" << a.max_catchup_speed
           << ",\"route_id\":" << a.route_id
           << ",\"route_origin\":[" << a.route_origin.x << "," << a.route_origin.z << "]"
           << ",\"route_progress\":" << a.route_progress
           << ",\"route_total_length\":" << a.route_total_length
           << ",\"route\":[";
        {
            size_t emitted = 0;
            for (size_t k = 0; k < a.path.size() && emitted < 24; ++k, ++emitted) {
                if (emitted > 0) ss << ",";
                ss << "[" << a.path[k].x << "," << a.path[k].z << "]";
            }
        }
        ss << "],\"shirt\":[" << a.shirt_color.x << "," << a.shirt_color.y << "," << a.shirt_color.z << "]"
           << ",\"pants\":[" << a.pants_color.x << "," << a.pants_color.y << "," << a.pants_color.z << "]"
           << ",\"skin\":[" << a.skin_color.x << "," << a.skin_color.y << "," << a.skin_color.z << "]"
           << ",\"speech\":\"" << json_escape(a.speech_line) << "\"}";
    }
    ss << "],\"scene_epoch\":" << scene_epoch_ << "}";
    return ss.str();
}

namespace {
const char* npc_state_str(NpcState st) {
    switch (st) {
        case NpcState::Idle:        return "IDLE";
        case NpcState::Walking:     return "WALKING";
        case NpcState::UsingObject: return "USING_OBJECT";
        case NpcState::Socializing: return "SOCIALIZING";
        case NpcState::ReactPlayer: return "REACT_PLAYER";
    }
    return "IDLE";
}
const char* posture_transition_str(NpcPostureTransition pt) {
    switch (pt) {
        case NpcPostureTransition::None:       return "NONE";
        case NpcPostureTransition::StandingUp: return "STANDING_UP";
        case NpcPostureTransition::GettingUp:  return "GETTING_UP";
    }
    return "NONE";
}
const char* interrupt_policy_str(NpcInterruptPolicy pol) {
    switch (pol) {
        case NpcInterruptPolicy::ImmediateInterrupt:   return "IMMEDIATE";
        case NpcInterruptPolicy::GracefulExit:         return "GRACEFUL_EXIT";
        case NpcInterruptPolicy::FinishCriticalAction: return "FINISH_CRITICAL";
        case NpcInterruptPolicy::PreserveHeldItem:     return "PRESERVE_HELD_ITEM";
    }
    return "IMMEDIATE";
}
const char* slot_state_str(SlotState st) {
    switch (st) {
        case SlotState::Free:     return "FREE";
        case SlotState::Reserved: return "RESERVED";
        case SlotState::Occupied: return "OCCUPIED";
        case SlotState::Disabled: return "DISABLED";
    }
    return "FREE";
}
} // namespace

std::string EngineServer::build_state_json_locked() const {
    CuandaSectorCoord sec = cuanda_rust_world_to_sector(player_.position.x, player_.position.z);
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(4);
    ss << "{"
       << "\"authoritative\":true"
       << ",\"scene_epoch\":" << scene_epoch_
       << ",\"tick\":" << tick_count_
       << ",\"sim_time\":" << sim_time_
       << ",\"tick_us\":" << last_tick_us_
       << ",\"visual_style\":\"" << visual_style_name(visual_style_) << "\""
       << ",\"player\":{"
       << "\"pos\":[" << player_.position.x << "," << player_.position.y << "," << player_.position.z << "]"
       << ",\"eye\":[" << player_.eye_position().x << "," << player_.eye_position().y << "," << player_.eye_position().z << "]"
       << ",\"vel\":[" << player_.velocity.x << "," << player_.velocity.y << "," << player_.velocity.z << "]"
       << ",\"yaw\":" << player_.yaw
       << ",\"pitch\":" << player_.pitch
       << ",\"grounded\":" << (player_.grounded ? "true" : "false")
       << ",\"climbing\":" << (player_.climbing ? "true" : "false")
       << ",\"posture\":" << static_cast<int>(player_.posture)
       << ",\"active_furniture_id\":" << player_.active_furniture_id
       << ",\"focused_id\":" << player_.focused_entity_id
       << ",\"focused_label\":\"" << json_escape(player_.focused_label) << "\""
       << ",\"last_event\":\"" << json_escape(player_.last_event) << "\""
       << "}"
       << ",\"npcs\":[";
    const auto& agents = npcs_.agents();
    for (size_t i = 0; i < agents.size(); ++i) {
        const auto& a = agents[i];
        const float posture_prog = (a.posture_transition_duration > 1e-4f)
            ? clampf(1.0f - (a.posture_transition_timer / a.posture_transition_duration), 0.0f, 1.0f)
            : 0.0f;
        if (i > 0) ss << ",";
        ss << "{\"id\":" << a.id
           << ",\"actor_id\":\"" << json_escape(a.actor_id) << "\""
           << ",\"name\":\"" << json_escape(a.name) << "\""
           << ",\"role\":\"" << json_escape(a.role) << "\""
           << ",\"pos\":[" << a.position.x << "," << a.position.y << "," << a.position.z << "]"
           << ",\"vel\":[" << a.velocity.x << "," << a.velocity.y << "," << a.velocity.z << "]"
           << ",\"yaw\":" << a.yaw
           << ",\"angular_vel\":" << a.angular_vel
           << ",\"accel_fwd\":" << a.accel_fwd
           << ",\"ground_slope\":" << a.ground_slope
           << ",\"walk_speed\":" << a.walk_speed
           << ",\"max_catchup_speed\":" << a.max_catchup_speed
           << ",\"route_id\":" << a.route_id
           << ",\"route_origin\":[" << a.route_origin.x << "," << a.route_origin.z << "]"
           << ",\"route_progress\":" << a.route_progress
           << ",\"route_total_length\":" << a.route_total_length
           << ",\"posture_transition\":\"" << posture_transition_str(a.posture_transition) << "\""
           << ",\"posture_progress\":" << posture_prog
           << ",\"interrupt_policy\":\"" << interrupt_policy_str(NpcSystem::classify_interrupt_policy(a)) << "\""
           << ",\"wave_timer\":" << a.wave_timer
           << ",\"route\":[";
        {
            size_t emitted = 0;
            for (size_t k = 0; k < a.path.size() && emitted < 24; ++k, ++emitted) {
                if (emitted > 0) ss << ",";
                ss << "[" << a.path[k].x << "," << a.path[k].z << "]";
            }
        }
        ss << "],\"state\":" << static_cast<int>(a.state)
           << ",\"state_name\":\"" << npc_state_str(a.state) << "\""
           << ",\"mood\":\"" << json_escape(a.mood) << "\""
           << ",\"task_label\":\"" << json_escape(a.task_label) << "\""
           << ",\"held_entity_id\":\"" << json_escape(a.held_entity_id) << "\""
           << ",\"seated\":" << (a.seated ? "true" : "false")
           << ",\"lying\":" << (a.lying ? "true" : "false")
           << ",\"reach_timer\":" << a.reach_timer
           << ",\"reason\":\"" << json_escape(a.last_decision_reason) << "\""
           << ",\"target_entity_id\":" << a.target_entity_id
           << ",\"reserved_object_id\":\"" << json_escape(a.reserved_object_id) << "\""
           << ",\"speech\":\"" << json_escape(a.speech_line) << "\""
           << ",\"walk_phase\":" << a.walk_phase
           << ",\"stuck_recoveries\":" << a.stuck_recoveries
           << ",\"needs\":{\"energy\":" << a.needs.energy
           << ",\"social\":" << a.needs.social
           << ",\"curiosity\":" << a.needs.curiosity
           << ",\"comfort\":" << a.needs.comfort << "}"
           << ",\"shirt\":[" << a.shirt_color.x << "," << a.shirt_color.y << "," << a.shirt_color.z << "]"
           << ",\"pants\":[" << a.pants_color.x << "," << a.pants_color.y << "," << a.pants_color.z << "]"
           << ",\"skin\":[" << a.skin_color.x << "," << a.skin_color.y << "," << a.skin_color.z << "]}";
    }
    ss << "],\"world_objects\":[";
    bool first_obj = true;
    for (const auto& e : scene_.entities) {
        const bool is_portable = e.interactable || !e.carrier_actor_id.empty() || e.tag == "furniture" || e.tag == "domestic" || e.tag == "nsambo_prop";
        if (!is_portable) continue;
        if (!first_obj) ss << ",";
        first_obj = false;
        const auto* sl = slots_.get_slot(e.entity_id);
        ss << "{\"id\":" << e.id
           << ",\"entity_id\":\"" << json_escape(e.entity_id) << "\""
           << ",\"pos\":[" << e.position.x << "," << e.position.y << "," << e.position.z << "]"
           << ",\"rotation_y\":" << e.rotation_y
           << ",\"state_open\":" << (e.state_open ? "true" : "false")
           << ",\"carrier_actor_id\":\"" << json_escape(e.carrier_actor_id) << "\""
           << ",\"slot_status\":\"" << (sl ? slot_state_str(sl->state) : "NONE") << "\""
           << ",\"occupied_by\":\"" << json_escape(sl ? sl->owner_actor_id : "") << "\"}";
    }
    ss << "],\"sector\":{\"x\":" << sec.sector_x << ",\"z\":" << sec.sector_z
       << ",\"in_bounds\":" << (sec.in_bounds ? "true" : "false") << "}"
       << ",\"gameplay\":{"
       << "\"kwanza\":" << kwanza_balance_
       << ",\"energy\":" << energy_
       << ",\"hunger\":" << hunger_
       << ",\"hydration\":" << hydration_
       << ",\"wanted\":" << static_cast<int>(wanted_level_)
#ifdef CUANDA_WITH_RUST
       << ",\"backend\":\"rust_ffi_linked\""
#else
       << ",\"backend\":\"cpp_abi_fallback\""
#endif
       << "}"
       << ",\"latest_event_seq\":" << bus_.latest_id()
       << "}";
    return ss.str();
}

std::string EngineServer::build_eai_status_json_locked() const {
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(4);
    ss << "{\"ok\":true"
       << ",\"engine\":\"Cuanda Engine v0.4\""
       << ",\"authority\":\"cpp20_60hz_thread\""
       << ",\"rhi_default\":\"" << render_backend_name(default_native_backend_kind()) << "\""
       << ",\"vulkan_compiled_in\":" << (is_vulkan_compiled_in() ? "true" : "false")
       << ",\"visual_style\":\"" << visual_style_name(visual_style_) << "\""
       << ",\"tick\":" << tick_count_
       << ",\"sim_time\":" << sim_time_
       << ",\"tick_us\":" << last_tick_us_
       << ",\"entity_count\":" << scene_.entities.size()
       << ",\"glb_mesh_count\":" << scene_.meshes.size()
       << ",\"npc_count\":" << npcs_.agents().size()
       << ",\"latest_event_seq\":" << bus_.latest_id()
       << "}";
    return ss.str();
}

std::string EngineServer::build_eai_slots_json_locked() const {
    return slots_.to_json();
}

void EngineServer::apply_input_json_locked(const std::string& body, bool step_immediately) {
    live_input_.move_forward = clampf(extract_json_float(body, "forward", 0.0f), -1.0f, 1.0f);
    live_input_.move_right   = clampf(extract_json_float(body, "right", 0.0f),   -1.0f, 1.0f);
    live_input_.yaw          = extract_json_float(body, "yaw", player_.yaw);
    live_input_.pitch        = clampf(extract_json_float(body, "pitch", player_.pitch), -1.42f, 1.42f);
    live_input_.sprint       = extract_json_bool(body, "sprint", false);
    if (extract_json_bool(body, "jump", false))     latched_jump_ = true;
    if (extract_json_bool(body, "interact", false)) latched_interact_ = true;
    if (extract_json_bool(body, "stand", false))    latched_stand_ = true;
    last_input_at_ = std::chrono::steady_clock::now();

    if (step_immediately) {
        float dt = clampf(extract_json_float(body, "dt", 1.0f / 60.0f), 0.002f, 0.05f);
        step_simulation_locked(dt);
    }
}

std::string EngineServer::handle_action_json_locked(const std::string& body) {
    std::string type = extract_json_string(body, "type", "");
    if (type == "interact") {
        latched_interact_ = true;
        step_simulation_locked(1.0f / 60.0f);
        return "{\"ok\":true,\"code\":\"OK\",\"message\":\"" + json_escape(player_.last_event) +
               "\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "stand") {
        InteractionSystem::exit_posture(player_, scene_, &slots_, &bus_, sim_time_);
        return "{\"ok\":true,\"code\":\"OK\",\"message\":\"" + json_escape(player_.last_event) +
               "\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "reset_player") {
        slots_.release_all_for_actor("player_001");
        for (auto& e : scene_.entities) {
            if (e.carrier_actor_id == "player_001") {
                e.carrier_actor_id.clear();
                e.position = e.home_position;
                e.rotation_y = 0.0f;
            }
        }
        player_ = PlayerState{};
        player_.position = scene_.spawn_pos;
        player_.yaw = scene_.spawn_yaw;
        player_.last_event = "Jogador reposto no ponto inicial.";
        live_input_.yaw = player_.yaw;
        live_input_.pitch = player_.pitch;
        bus_.emit("PLAYER_RESET", sim_time_, "player_001", "", "{}");
        return "{\"ok\":true,\"code\":\"OK\",\"message\":\"reset_player\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "set_style") {
        std::string preset = extract_json_string(body, "style", "ModernPBR");
        if (preset == "PSXRetro" || preset == "psx") visual_style_ = VisualStylePreset::PsxRetro;
        else if (preset == "StylizedAngola" || preset == "angola") visual_style_ = VisualStylePreset::StylizedAngola;
        else visual_style_ = VisualStylePreset::ModernPbr;
        return "{\"ok\":true,\"code\":\"OK\",\"visual_style\":\"" + std::string(visual_style_name(visual_style_)) +
               "\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "claim_slot") {
        std::string eid = extract_json_string(body, "entity_id", "");
        auto res = slots_.reserve_slot(eid, "player_001", sim_time_, 3600.0);
        if (res == ReserveResult::Success || res == ReserveResult::AlreadyReserved) {
            res = slots_.occupy_slot(eid, "player_001");
        }
        if (res == ReserveResult::Success) {
            bus_.emit("SLOT_OCCUPIED", sim_time_, "player_001", eid, "{}");
            return "{\"ok\":true,\"code\":\"OK\",\"state\":" + build_state_json_locked() + "}";
        }
        return "{\"ok\":false,\"code\":\"SLOT_OCCUPIED\",\"message\":\"Objeto já ocupado por outro morador.\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "release_slot") {
        slots_.release_all_for_actor("player_001");
        return "{\"ok\":true,\"code\":\"OK\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "toggle_object") {
        std::string eid = extract_json_string(body, "entity_id", "");
        if (Entity* ent = scene_.find_by_entity_id(eid)) {
            ent->state_open = extract_json_bool(body, "open", !ent->state_open);
            bus_.emit("PLAYER_TOGGLED_OBJECT", sim_time_, "player_001", ent->entity_id,
                      ent->state_open ? "{\"open\":true}" : "{\"open\":false}");
            return "{\"ok\":true,\"code\":\"OK\",\"state\":" + build_state_json_locked() + "}";
        }
        return "{\"ok\":false,\"code\":\"OBJECT_NOT_FOUND\",\"message\":\"Entity not found\"}";
    }
    if (type == "pickup_object") {
        std::string eid = extract_json_string(body, "entity_id", "");
        uint32_t num_id = static_cast<uint32_t>(std::max(0.0f, extract_json_float(body, "id", 0.0f)));
        Entity* ent = !eid.empty() ? scene_.find_by_entity_id(eid) : nullptr;
        if (!ent && num_id > 0) ent = scene_.find_by_id(num_id);
        if (!ent) {
            return "{\"ok\":false,\"code\":\"OBJECT_NOT_FOUND\",\"message\":\"Objeto não encontrado.\"}";
        }
        // Reject immovable architecture / terrain
        if (ent->tag == "ground" || ent->tag == "road" || ent->tag == "sidewalk" ||
            ent->tag == "boundary" || ent->tag == "ramp" || ent->tag == "stairs" ||
            ent->tag == "stairs_top" || ent->tag == "climb_pad" || ent->tag == "building" ||
            ent->tag == "wall" || ent->kind == EntityKind::Ramp || ent->kind == EntityKind::Door) {
            return "{\"ok\":false,\"code\":\"NOT_CARRYABLE\",\"message\":\"Estrutura fixa não pode ser carregada.\"}";
        }
        // Reject stealing directly out of an NPC's hand
        if (!ent->carrier_actor_id.empty() && ent->carrier_actor_id != "player_001") {
            return "{\"ok\":false,\"code\":\"HELD_BY_NPC\",\"message\":\"Este objeto está na mão de outro morador.\",\"state\":" + build_state_json_locked() + "}";
        }
        // Reject picking up furniture currently occupied by an NPC
        if (const SmartSlot* sl = slots_.get_slot(ent->entity_id)) {
            if (sl->state == SlotState::Occupied && !sl->owner_actor_id.empty() && sl->owner_actor_id != "player_001") {
                return "{\"ok\":false,\"code\":\"SLOT_OCCUPIED\",\"message\":\"Objeto em uso por outro morador.\",\"state\":" + build_state_json_locked() + "}";
            }
        }
        // Release any previous entity held by player_001 (single carried item invariant)
        for (auto& other : scene_.entities) {
            if (other.id != ent->id && other.carrier_actor_id == "player_001") {
                other.carrier_actor_id.clear();
            }
        }
        ent->carrier_actor_id = "player_001";
        if (ent->kind == EntityKind::Chair || ent->kind == EntityKind::Bed) {
            auto r = slots_.reserve_slot(ent->entity_id, "player_001", sim_time_, 3600.0);
            if (r == ReserveResult::Success || r == ReserveResult::AlreadyReserved) {
                slots_.occupy_slot(ent->entity_id, "player_001");
            }
        }
        npcs_.on_item_claimed_by_actor(ent->entity_id, "player_001", scene_, &slots_, &bus_, sim_time_);
        bus_.emit("PLAYER_PICKED_OBJECT", sim_time_, "player_001", ent->entity_id, "{}");
        return "{\"ok\":true,\"code\":\"OK\",\"entity_id\":\"" + json_escape(ent->entity_id) +
               "\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "drop_object") {
        std::string eid = extract_json_string(body, "entity_id", "");
        uint32_t num_id = static_cast<uint32_t>(std::max(0.0f, extract_json_float(body, "id", 0.0f)));
        Entity* ent = !eid.empty() ? scene_.find_by_entity_id(eid) : nullptr;
        if (!ent && num_id > 0) ent = scene_.find_by_id(num_id);
        if (!ent) {
            return "{\"ok\":false,\"code\":\"OBJECT_NOT_FOUND\",\"message\":\"Objeto não encontrado.\"}";
        }
        // Allow both initial release (carrier == player_001) AND landing sync (carrier already cleared by throw)
        // while still protecting items actively carried by an NPC!
        if (ent->carrier_actor_id == "player_001" || ent->carrier_actor_id.empty()) {
            const bool was_held = (ent->carrier_actor_id == "player_001");
            ent->carrier_actor_id.clear();
            const float dx = clampf(extract_json_float(body, "x", ent->position.x), -82.0f, 96.0f);
            const float dy = clampf(extract_json_float(body, "y", ent->position.y), 0.0f, 18.0f);
            const float dz = clampf(extract_json_float(body, "z", ent->position.z), -34.0f, 36.0f);
            ent->position = {dx, dy, dz};
            ent->rotation_y = extract_json_float(body, "rotation_y", ent->rotation_y);
            if (was_held && (ent->kind == EntityKind::Chair || ent->kind == EntityKind::Bed)) {
                slots_.release_slot(ent->entity_id, "player_001");
            }
            if (was_held) {
                bus_.emit("PLAYER_DROPPED_OBJECT", sim_time_, "player_001", ent->entity_id, "{}");
            }
        }
        return "{\"ok\":true,\"code\":\"OK\",\"state\":" + build_state_json_locked() + "}";
    }
    if (type == "carry_update") {
        std::string eid = extract_json_string(body, "entity_id", "");
        uint32_t num_id = static_cast<uint32_t>(std::max(0.0f, extract_json_float(body, "id", 0.0f)));
        Entity* ent = !eid.empty() ? scene_.find_by_entity_id(eid) : nullptr;
        if (!ent && num_id > 0) ent = scene_.find_by_id(num_id);
        if (ent && ent->carrier_actor_id == "player_001") {
            ent->position = {
                clampf(extract_json_float(body, "x", ent->position.x), -82.0f, 96.0f),
                clampf(extract_json_float(body, "y", ent->position.y), 0.0f, 18.0f),
                clampf(extract_json_float(body, "z", ent->position.z), -34.0f, 36.0f),
            };
            ent->rotation_y = extract_json_float(body, "rotation_y", ent->rotation_y);
        }
        return "{\"ok\":true,\"code\":\"OK\"}";
    }
    return "{\"ok\":false,\"code\":\"UNKNOWN_ACTION\",\"message\":\"Unknown action type: " + json_escape(type) + "\"}";
}

void EngineServer::handle_client(int client_fd) {
    // Set socket recv timeout (2s) so slow/stalled clients cannot hang the HTTP loop
    timeval tv{2, 0};
    ::setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));

    std::string req;
    req.reserve(4096);
    char buf[4096];
    size_t hdr_end = std::string::npos;

    while (req.size() <= kMaxPayloadBytes) {
        ssize_t n = ::recv(client_fd, buf, sizeof(buf), 0);
        if (n <= 0) break;
        req.append(buf, static_cast<size_t>(n));
        hdr_end = req.find("\r\n\r\n");
        if (hdr_end != std::string::npos) break;
    }
    if (req.empty()) return;
    if (req.size() > kMaxPayloadBytes) {
        send_text(client_fd, 413, "Payload Too Large", "application/json",
                  "{\"ok\":false,\"code\":\"PAYLOAD_TOO_LARGE\",\"max_bytes\":65536}", config_.cors_origin);
        return;
    }

    std::string head = (hdr_end != std::string::npos) ? req.substr(0, hdr_end) : req;
    std::string body = (hdr_end != std::string::npos) ? req.substr(hdr_end + 4) : "";

    std::istringstream line_ss(head);
    std::string method, raw_path;
    line_ss >> method >> raw_path;

    const bool is_studio_upload = (raw_path.rfind("/api/studio/", 0) == 0);
    const bool is_cors_upload = (raw_path.rfind("/api/cors/", 0) == 0) || (raw_path.rfind("/api/editor/", 0) == 0);
    const size_t max_body_limit = is_studio_upload ? (24u * 1024u * 1024u)
                                : is_cors_upload   ? (4u * 1024u * 1024u)
                                                   : kMaxPayloadBytes;
    if (is_studio_upload || is_cors_upload) {
        timeval tv_long{15, 0};
        ::setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, &tv_long, sizeof(tv_long));
    }

    size_t cl_pos = head.find("Content-Length:");
    if (cl_pos == std::string::npos) cl_pos = head.find("content-length:");
    if (cl_pos != std::string::npos) {
        long cl_raw = std::atol(head.c_str() + cl_pos + 15);
        if (cl_raw < 0 || static_cast<size_t>(cl_raw) > max_body_limit) {
            send_text(client_fd, 413, "Payload Too Large", "application/json",
                      "{\"ok\":false,\"code\":\"PAYLOAD_TOO_LARGE\",\"max_bytes\":" + std::to_string(max_body_limit) + "}", config_.cors_origin);
            ::shutdown(client_fd, SHUT_WR);
            // Briefly drain inbound buffer so closing socket does not emit TCP RST before client reads 413
            while (::recv(client_fd, buf, sizeof(buf), MSG_DONTWAIT) > 0) {}
            return;
        }
        size_t cl = static_cast<size_t>(cl_raw);
        if (cl > body.size()) body.reserve(cl);
        while (body.size() < cl) {
            ssize_t m = ::recv(client_fd, buf, sizeof(buf), 0);
            if (m <= 0) break;
            body.append(buf, static_cast<size_t>(m));
            if (body.size() > max_body_limit) {
                send_text(client_fd, 413, "Payload Too Large", "application/json",
                          "{\"ok\":false,\"code\":\"PAYLOAD_TOO_LARGE\",\"max_bytes\":" + std::to_string(max_body_limit) + "}", config_.cors_origin);
                return;
            }
        }
    }

    if (method != "GET" && method != "POST" && method != "OPTIONS") {
        send_text(client_fd, 405, "Method Not Allowed", "application/json",
                  "{\"ok\":false,\"code\":\"METHOD_NOT_ALLOWED\"}", config_.cors_origin);
        return;
    }

    std::string path = raw_path;
    std::string query;
    if (size_t q = raw_path.find('?'); q != std::string::npos) {
        path = raw_path.substr(0, q);
        query = raw_path.substr(q + 1);
    }

    // Path traversal / malformed request guard (BUG-008)
    if (path.empty() || path[0] != '/' || path.find("..") != std::string::npos || path.find('\\') != std::string::npos) {
        send_text(client_fd, 400, "Bad Request", "application/json",
                  "{\"ok\":false,\"code\":\"INVALID_PATH\"}", config_.cors_origin);
        return;
    }

    if (method == "OPTIONS") {
        send_text(client_fd, 204, "No Content", "text/plain", "", config_.cors_origin);
        return;
    }

    // Viewer HTML & modular ES6 JS files
    if (method == "GET" && (path == "/" || path == "/index.html")) {
        std::string html;
        if (read_file_str(config_.repo_root + "/engine/viewer/index.html", html)) {
            send_text(client_fd, 200, "OK", "text/html; charset=utf-8", html, config_.cors_origin);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "text/plain", "viewer/index.html not found", config_.cors_origin);
        }
        return;
    }

    // Interactive 3D Model Studio & AI-Refinement Editor (/studio or /studio.html)
    if (method == "GET" && (path == "/studio" || path == "/studio.html")) {
        std::string html;
        if (read_file_str(config_.repo_root + "/engine/viewer/studio.html", html)) {
            send_text(client_fd, 200, "OK", "text/html; charset=utf-8", html, config_.cors_origin);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "text/plain", "viewer/studio.html not found", config_.cors_origin);
        }
        return;
    }

    // Studio API: list workspace GLB/OBJ models, upload/serve models, save annotations & snapshots for AI agent!
    if (method == "GET" && path == "/api/studio/list") {
        namespace fs = std::filesystem;
        std::ostringstream ss;
        ss << "{\"ok\":true,\"models\":[";
        bool first = true;
        auto scan_dir = [&](const std::string& dir, const std::string& source) {
            std::error_code ec;
            if (!fs::exists(dir, ec)) return;
            for (const auto& entry : fs::directory_iterator(dir, ec)) {
                if (!entry.is_regular_file()) continue;
                std::string fn = entry.path().filename().string();
                if (!is_safe_model_filename(fn)) continue;
                if (!first) ss << ",";
                first = false;
                ss << "{\"name\":\"" << json_escape(fn) << "\",\"source\":\"" << source
                   << "\",\"size\":" << entry.file_size(ec) << "}";
            }
        };
        scan_dir(config_.repo_root + "/assets/studio_models", "studio");
        scan_dir(config_.repo_root + "/assets/props/nsambo", "nsambo");
        ss << "]}";
        send_text(client_fd, 200, "OK", "application/json", ss.str(), config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/studio/upload") {
        std::string name;
        if (size_t np = query.find("name="); np != std::string::npos) {
            name = query.substr(np + 5);
            if (size_t amp = name.find('&'); amp != std::string::npos) name = name.substr(0, amp);
        }
        if (!is_safe_model_filename(name)) {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"code\":\"INVALID_MODEL_NAME\",\"hint\":\"Use alphanumeric .glb/.obj filename\"}", config_.cors_origin);
            return;
        }
        const std::string out_path = config_.repo_root + "/assets/studio_models/" + name;
        if (write_file_bytes(out_path, body.data(), body.size())) {
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"name\":\"" + json_escape(name) + "\",\"path\":\"assets/studio_models/" +
                      json_escape(name) + "\",\"bytes\":" + std::to_string(body.size()) + "}",
                      config_.cors_origin);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "application/json",
                      "{\"ok\":false,\"code\":\"WRITE_FAILED\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path.rfind("/api/anim-pack/", 0) == 0) {
        std::string fn = path.substr(15);
        bool safe = !fn.empty() && fn.size() <= 80 && fn.size() > 5 && fn.substr(fn.size() - 5) == ".json";
        for (char c : fn) {
            if (!std::isalnum(static_cast<unsigned char>(c)) && c != '_' && c != '-' && c != '.') safe = false;
        }
        if (!safe || fn.find("..") != std::string::npos) {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"code\":\"INVALID_ANIM_PACK\"}", config_.cors_origin);
            return;
        }
        std::string json;
        if (read_file_str(config_.repo_root + "/assets/animation_library/integrated/" + fn, json)) {
            send_http(client_fd, 200, "OK", "application/json", json.data(), json.size(), config_.cors_origin, "no-store");
        } else {
            send_text(client_fd, 404, "Not Found", "application/json",
                      "{\"ok\":false,\"code\":\"ANIM_PACK_NOT_FOUND\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path.rfind("/assets/house_pack/", 0) == 0) {
        std::string rel = path.substr(19); // e.g. "models/tree_oak.glb" or "textures/concrete-wall.jpg"
        // Strict path validation (only models/* or textures/*, no traversal)
        const bool valid_sub = (rel.rfind("models/", 0) == 0 || rel.rfind("textures/", 0) == 0);
        const bool has_bad = (rel.find("..") != std::string::npos || rel.find('\\') != std::string::npos);
        if (!valid_sub || has_bad) {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"code\":\"INVALID_ASSET_PATH\"}", config_.cors_origin);
            return;
        }
        std::vector<uint8_t> bytes;
        if (read_file_bytes(config_.repo_root + "/assets/house_pack/" + rel, bytes)) {
            std::string mime = "application/octet-stream";
            if (rel.size() > 4 && rel.substr(rel.size() - 4) == ".glb") mime = "model/gltf-binary";
            else if (rel.size() > 4 && rel.substr(rel.size() - 4) == ".jpg") mime = "image/jpeg";
            else if (rel.size() > 4 && rel.substr(rel.size() - 4) == ".png") mime = "image/png";
            send_http(client_fd, 200, "OK", mime, bytes.data(), bytes.size(), config_.cors_origin, "public, max-age=3600");
        } else {
            send_text(client_fd, 404, "Not Found", "application/json",
                      "{\"ok\":false,\"code\":\"ASSET_NOT_FOUND\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path.rfind("/assets/racing_cars/", 0) == 0) {
        std::string rel = path.substr(20); // e.g. "race.glb" or "ASSET_MANIFEST.json"
        bool safe = !rel.empty() && rel.find("..") == std::string::npos &&
                    rel.find('/') == std::string::npos && rel.find('\\') == std::string::npos;
        if (!safe) {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"code\":\"INVALID_ASSET_PATH\"}", config_.cors_origin);
            return;
        }
        std::vector<uint8_t> bytes;
        if (read_file_bytes(config_.repo_root + "/assets/racing_cars/" + rel, bytes)) {
            std::string mime = "application/octet-stream";
            if (rel.size() > 4 && rel.substr(rel.size() - 4) == ".glb") mime = "model/gltf-binary";
            else if (rel.size() > 5 && rel.substr(rel.size() - 5) == ".json") mime = "application/json";
            send_http(client_fd, 200, "OK", mime, bytes.data(), bytes.size(), config_.cors_origin, "public, max-age=3600");
        } else {
            send_text(client_fd, 404, "Not Found", "application/json",
                      "{\"ok\":false,\"code\":\"ASSET_NOT_FOUND\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path.rfind("/api/studio/model/", 0) == 0) {
        std::string fn = path.substr(18);
        if (!is_safe_model_filename(fn)) {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"code\":\"INVALID_MODEL_NAME\"}", config_.cors_origin);
            return;
        }
        std::vector<uint8_t> bytes;
        bool found = read_file_bytes(config_.repo_root + "/assets/studio_models/" + fn, bytes) ||
                     read_file_bytes(config_.repo_root + "/assets/props/nsambo/" + fn, bytes);
        if (found) {
            std::string mime = (fn.size() > 4 && fn.substr(fn.size() - 4) == ".obj") ? "text/plain; charset=utf-8" : "model/gltf-binary";
            send_http(client_fd, 200, "OK", mime, bytes.data(), bytes.size(), config_.cors_origin, "no-store");
        } else {
            send_text(client_fd, 404, "Not Found", "application/json",
                      "{\"ok\":false,\"code\":\"MODEL_NOT_FOUND\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path == "/api/studio/annotations") {
        std::string json;
        if (read_file_str(config_.repo_root + "/assets/studio_models/annotations.json", json)) {
            send_text(client_fd, 200, "OK", "application/json", json, config_.cors_origin);
        } else {
            send_text(client_fd, 200, "OK", "application/json", "{\"model\":null,\"marks\":[]}", config_.cors_origin);
        }
        return;
    }

    if (method == "POST" && path == "/api/studio/annotations") {
        const std::string out_path = config_.repo_root + "/assets/studio_models/annotations.json";
        if (write_file_bytes(out_path, body.data(), body.size())) {
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"path\":\"assets/studio_models/annotations.json\",\"bytes\":" + std::to_string(body.size()) + "}",
                      config_.cors_origin);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "application/json",
                      "{\"ok\":false,\"code\":\"WRITE_FAILED\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "POST" && path == "/api/studio/snapshot") {
        const std::string out_path = config_.repo_root + "/assets/studio_models/latest_annotated_view.png";
        if (write_file_bytes(out_path, body.data(), body.size())) {
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"path\":\"assets/studio_models/latest_annotated_view.png\",\"bytes\":" + std::to_string(body.size()) + "}",
                      config_.cors_origin);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "application/json",
                      "{\"ok\":false,\"code\":\"WRITE_FAILED\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path == "/renderer.js") {
        std::string js;
        if (read_file_str(config_.repo_root + "/engine/viewer/renderer.js", js)) {
            send_text(client_fd, 200, "OK", "application/javascript; charset=utf-8", js, config_.cors_origin);
        } else {
            send_text(client_fd, 404, "Not Found", "text/plain", "renderer.js not found", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path.rfind("/js/", 0) == 0) {
        std::string fname = path.substr(4);
        if (!is_safe_js_filename(fname)) {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"code\":\"INVALID_MODULE_NAME\"}", config_.cors_origin);
            return;
        }
        std::string js;
        if (read_file_str(config_.repo_root + "/engine/viewer/js/" + fname, js)) {
            send_text(client_fd, 200, "OK", "application/javascript; charset=utf-8", js, config_.cors_origin);
        } else {
            send_text(client_fd, 404, "Not Found", "application/json",
                      "{\"ok\":false,\"code\":\"MODULE_NOT_FOUND\"}", config_.cors_origin);
        }
        return;
    }

    // Procedural BMP textures
    if (method == "GET" && path.rfind("/api/tex/", 0) == 0 && path.size() > 13 &&
        path.substr(path.size() - 4) == ".bmp") {
        std::string mat = path.substr(9, path.size() - 13);
        std::vector<uint8_t> bmp;
        if (TextureBaker::bake_bmp(mat, bmp)) {
            send_http(client_fd, 200, "OK", "image/bmp", bmp.data(), bmp.size(), config_.cors_origin, "public, max-age=3600");
        } else {
            send_text(client_fd, 404, "Not Found", "application/json", "{\"error\":\"unknown_material\"}", config_.cors_origin);
        }
        return;
    }

    // BUG-004: Real embedded/external GLB PBR baseColor & emissive textures!
    if (method == "GET" && (path.rfind("/api/glb-tex/", 0) == 0 || path.rfind("/api/glb-emissive/", 0) == 0)) {
        const bool is_emissive = (path.rfind("/api/glb-emissive/", 0) == 0);
        const std::string idx_str = path.substr(is_emissive ? 18 : 13);
        int idx = -1;
        try { idx = std::stoi(idx_str); } catch (...) { idx = -1; }
        std::vector<uint8_t> bytes;
        std::string mime;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            if (idx >= 0 && static_cast<size_t>(idx) < scene_.meshes.size()) {
                const auto& pm = scene_.meshes[static_cast<size_t>(idx)].material;
                if (is_emissive && pm.has_emissive_tex()) {
                    bytes = pm.emissive_tex;
                    mime = pm.emissive_mime.empty() ? "image/png" : pm.emissive_mime;
                } else if (!is_emissive && pm.has_base_color_tex()) {
                    bytes = pm.base_color_tex;
                    mime = pm.base_color_mime.empty() ? "image/png" : pm.base_color_mime;
                }
            }
        }
        if (!bytes.empty()) {
            send_http(client_fd, 200, "OK", mime, bytes.data(), bytes.size(), config_.cors_origin, "public, max-age=3600");
        } else {
            send_text(client_fd, 404, "Not Found", "application/json",
                      "{\"ok\":false,\"code\":\"GLB_TEXTURE_NOT_FOUND\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path == "/api/scene") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = build_scene_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "GET" && path == "/api/audit") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = SceneAuditor::audit(scene_).to_json();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "GET" && (path == "/api/state" || path == "/api/sim/state")) {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = build_state_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    // Authoritative C++20 player input endpoint (BUG-001: NO client coordinate authority!)
    if (method == "POST" && (path == "/api/sim/input" || path == "/api/input")) {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            apply_input_json_locked(body, path == "/api/input");
            payload = build_state_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/sim/action") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = handle_action_json_locked(body);
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    // Persistent World State Snapshot Save/Load (Architectural Principle #3)
    if (method == "GET" && path == "/api/sim/save") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = WorldPersistence::serialize_json(
                scene_, player_, npcs_, kwanza_balance_, energy_, hunger_, hydration_);
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/sim/load") {
        std::string payload;
        bool ok = false;
        std::string err;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            ok = WorldPersistence::deserialize_json(
                body, scene_, player_, npcs_, kwanza_balance_, energy_, hunger_, hydration_, err);
            if (ok) {
                scene_epoch_++;
                bus_.emit("WORLD_STATE_LOADED", sim_time_, "engine", scene_.name, "{}");
                payload = "{\"ok\":true,\"code\":\"OK\",\"state\":" + build_state_json_locked() + "}";
            } else {
                payload = "{\"ok\":false,\"code\":\"INVALID_SAVE\",\"message\":\"" + json_escape(err) + "\"}";
            }
        }
        send_text(client_fd, ok ? 200 : 400, ok ? "OK" : "Bad Request", "application/json", payload, config_.cors_origin);
        return;
    }

    // Synchronize gameplay economy/needs + bounded predicted player position for C++20 NPC awareness
    if (method == "POST" && path == "/api/sync") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            const float px = extract_json_float(body, "x", player_.position.x);
            const float py = extract_json_float(body, "y", player_.position.y);
            const float pz = extract_json_float(body, "z", player_.position.z);
            // Sanity-bounded validation (rejects out-of-world forged coordinates like 999)
            if (px >= -19.5f && px <= 19.5f && pz >= -19.5f && pz <= 19.5f && py >= -0.2f && py <= 12.0f) {
                player_.position = {px, py, pz};
                player_.yaw = extract_json_float(body, "yaw", player_.yaw);
                player_.pitch = clampf(extract_json_float(body, "pitch", player_.pitch), -1.42f, 1.42f);
            }
            const bool sprint = extract_json_bool(body, "sprint", false);
            const bool resting = extract_json_bool(body, "resting", false);
            const float dt = clampf(extract_json_float(body, "dt", 0.25f), 0.01f, 1.0f);
            const int64_t bonus_kz = static_cast<int64_t>(extract_json_float(body, "bonus_kz", 0.0f));
            CuandaGameplayState g{kwanza_balance_, wanted_level_, 0, {energy_, hunger_, hydration_, 100.0f, 100.0f}};
            if (bonus_kz != 0) cuanda_rust_apply_transaction(&g, bonus_kz);
            cuanda_rust_gameplay_tick(&g, dt, sprint ? 1u : 0u);
            if (resting) g.needs.energy = std::min(100.0f, g.needs.energy + 6.5f * dt);
            kwanza_balance_ = g.kwanza_balance;
            energy_ = g.needs.energy;
            hunger_ = g.needs.hunger;
            hydration_ = g.needs.hydration;
            payload = build_state_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/reset") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            handle_action_json_locked("{\"type\":\"reset_player\"}");
            payload = build_state_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    // Cúanda Observability & Replay System (CORS) — Persistent Session Storage & Query API (/api/cors/*)
    if (method == "POST" && path == "/api/cors/session/start") {
        std::string sid = extract_json_string(body, "session_id");
        std::string meta = extract_json_raw_object(body, "metadata", "{}");
        std::string err;
        if (obs_store_.start_session(sid, meta, err)) {
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"session_id\":\"" + json_escape(sid) +
                      "\",\"workspace_dir\":\"" + json_escape(obs_store_.sessions_root() + "/" + sid) + "\"}",
                      config_.cors_origin);
        } else {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"error\":\"" + json_escape(err) + "\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "POST" && path == "/api/cors/session/end") {
        std::string sid = extract_json_string(body, "session_id");
        std::string meta = extract_json_raw_object(body, "metadata", "{}");
        std::string err;
        if (obs_store_.end_session(sid, meta, err)) {
            send_text(client_fd, 200, "OK", "application/json", "{\"ok\":true}", config_.cors_origin);
        } else {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"error\":\"" + json_escape(err) + "\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "POST" && path == "/api/cors/session/events") {
        std::string sid = extract_json_string(body, "session_id");
        std::string jsonl = extract_json_string(body, "jsonl");
        std::string narr = extract_json_string(body, "narration");
        std::string perf = extract_json_string(body, "perf_csv");
        std::string err;
        if (obs_store_.append_batch(sid, jsonl, narr, perf, err)) {
            send_text(client_fd, 200, "OK", "application/json", "{\"ok\":true}", config_.cors_origin);
        } else {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"error\":\"" + json_escape(err) + "\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "POST" && path == "/api/cors/session/report") {
        std::string sid = extract_json_string(body, "session_id");
        std::string report_obj = extract_json_raw_object(body, "report", "{}");
        std::string ev_line = extract_json_string(body, "event_jsonl");
        std::string narr = extract_json_string(body, "narration");
        std::string shot_name = extract_json_string(body, "screenshot_name");
        std::string shot_b64 = extract_json_string(body, "screenshot_b64");
        std::string snap_name = extract_json_string(body, "snapshot_name");
        std::string snap_json = extract_json_raw_object(body, "state_snapshot_data", "");
        if (snap_json.empty()) snap_json = extract_json_raw_object(body, "snapshot", "");
        std::string err;
        if (obs_store_.save_user_report(sid, report_obj, ev_line, narr, shot_name, shot_b64, snap_name, snap_json, err)) {
            send_text(client_fd, 200, "OK", "application/json", "{\"ok\":true}", config_.cors_origin);
        } else {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"error\":\"" + json_escape(err) + "\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "POST" && path == "/api/cors/session/incident") {
        std::string sid = extract_json_string(body, "session_id");
        std::string iid = extract_json_string(body, "incident_id");
        std::string inc_json = extract_json_raw_object(body, "incident", "{}");
        std::string snap_json = extract_json_raw_object(body, "state_snapshot_data", "");
        if (snap_json.empty()) snap_json = extract_json_raw_object(body, "snapshot", "");
        std::string before_b64 = extract_json_string(body, "screenshot_before_b64");
        std::string after_b64 = extract_json_string(body, "screenshot_after_b64");
        std::string narr = extract_json_string(body, "narration");
        std::string err;
        if (obs_store_.save_incident(sid, iid, inc_json, snap_json, before_b64, after_b64, narr, err)) {
            send_text(client_fd, 200, "OK", "application/json", "{\"ok\":true}", config_.cors_origin);
        } else {
            send_text(client_fd, 400, "Bad Request", "application/json",
                      "{\"ok\":false,\"error\":\"" + json_escape(err) + "\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "POST" && path == "/api/test-audit/report") {
        std::error_code ec;
        std::filesystem::create_directories("sessions", ec);
        std::string line = body;
        for (char& ch : line) {
            if (ch == '\r' || ch == '\n') ch = ' ';
        }
        std::ofstream ofs("sessions/human_test_audits.jsonl", std::ios::app);
        if (ofs.is_open()) {
            ofs << line << "\n";
            ofs.close();
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"path\":\"sessions/human_test_audits.jsonl\"}", config_.cors_origin);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "application/json",
                      "{\"ok\":false,\"error\":\"Failed to write sessions/human_test_audits.jsonl\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path == "/api/test-audit/reports") {
        std::ifstream ifs("sessions/human_test_audits.jsonl");
        std::ostringstream oss;
        oss << "{\"ok\":true,\"reports\":[";
        bool first = true;
        if (ifs.is_open()) {
            std::string ln;
            while (std::getline(ifs, ln)) {
                if (ln.empty()) continue;
                if (!first) oss << ",";
                oss << ln;
                first = false;
            }
        }
        oss << "]}";
        send_text(client_fd, 200, "OK", "application/json", oss.str(), config_.cors_origin);
        return;
    }

    // Cúanda Editor v1.0 API: Asset Discovery & Scene Save/Load (/api/editor/*)
    if (method == "GET" && path == "/api/editor/assets") {
        std::ostringstream oss;
        oss << "{\"ok\":true,\"models\":[";
        bool first = true;
        const std::pair<std::string, std::string> dirs[] = {
            {"assets/house_pack/models", "/assets/house_pack/models/"},
            {"assets/props/nsambo", "/assets/props/nsambo/"},
            {"assets/studio_models", "/assets/studio_models/"},
            {"assets/racing_cars", "/assets/racing_cars/"},
        };
        std::error_code ec;
        for (const auto& d : dirs) {
            if (!std::filesystem::exists(d.first, ec)) continue;
            for (const auto& entry : std::filesystem::directory_iterator(d.first, ec)) {
                if (!entry.is_regular_file(ec)) continue;
                std::string fn = entry.path().filename().string();
                if (fn.size() < 5 || fn.substr(fn.size() - 4) != ".glb") continue;
                if (fn == "ana_rigged.glb") continue; // Skip character skeletal rig
                std::string key = fn.substr(0, fn.size() - 4);
                std::string cat = (key.rfind("noir_", 0) == 0) ? "noir_urban"
                                : (d.first.find("nsambo") != std::string::npos ? "angola_props" : "house_furniture");
                if (!first) oss << ",";
                oss << "{\"key\":\"" << json_escape(key) << "\",\"url\":\"" << json_escape(d.second + fn)
                    << "\",\"category\":\"" << cat << "\",\"bytes\":" << entry.file_size(ec) << "}";
                first = false;
            }
        }
        oss << "]}";
        send_text(client_fd, 200, "OK", "application/json", oss.str(), config_.cors_origin);
        return;
    }

    if (method == "GET" && path == "/api/editor/scenes") {
        std::error_code ec;
        std::filesystem::create_directories("world/editor_scenes", ec);
        std::ostringstream oss;
        oss << "{\"ok\":true,\"scenes\":[";
        bool first = true;
        for (const auto& entry : std::filesystem::directory_iterator("world/editor_scenes", ec)) {
            if (!entry.is_regular_file(ec)) continue;
            std::string fn = entry.path().filename().string();
            if (fn.size() < 6 || fn.substr(fn.size() - 5) != ".json") continue;
            if (!first) oss << ",";
            oss << "{\"name\":\"" << json_escape(fn) << "\",\"bytes\":" << entry.file_size(ec) << "}";
            first = false;
        }
        oss << "]}";
        send_text(client_fd, 200, "OK", "application/json", oss.str(), config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/editor/scene/save") {
        std::string raw_name = extract_json_string(body, "name");
        if (raw_name.empty()) raw_name = "untitled_scene";
        std::string safe;
        for (char c : raw_name) {
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-')
                safe.push_back(c);
            else if (c == ' ')
                safe.push_back('_');
        }
        if (safe.empty()) safe = "untitled_scene";
        std::error_code ec;
        std::filesystem::create_directories("world/editor_scenes", ec);
        std::string out_path = "world/editor_scenes/" + safe + ".cuanda.json";
        std::ofstream ofs(out_path, std::ios::binary | std::ios::trunc);
        if (ofs.is_open()) {
            ofs << body;
            ofs.close();
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"file\":\"" + json_escape(safe + ".cuanda.json") + "\",\"path\":\"" + json_escape(out_path) + "\"}",
                      config_.cors_origin);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "application/json",
                      "{\"ok\":false,\"error\":\"Failed to save editor scene\"}", config_.cors_origin);
        }
        return;
    }

    if (method == "GET" && path.rfind("/api/editor/scene/", 0) == 0) {
        std::string fn = path.substr(std::strlen("/api/editor/scene/"));
        if (fn.empty() || fn.find("..") != std::string::npos || fn.find('/') != std::string::npos || fn.find('\\') != std::string::npos) {
            send_text(client_fd, 400, "Bad Request", "application/json", "{\"ok\":false,\"error\":\"Invalid scene name\"}", config_.cors_origin);
            return;
        }
        std::ifstream ifs("world/editor_scenes/" + fn, std::ios::binary);
        if (!ifs.is_open()) {
            send_text(client_fd, 404, "Not Found", "application/json", "{\"ok\":false,\"error\":\"Scene not found\"}", config_.cors_origin);
            return;
        }
        std::ostringstream oss;
        oss << ifs.rdbuf();
        send_text(client_fd, 200, "OK", "application/json", oss.str(), config_.cors_origin);
        return;
    }

    if (method == "GET" && path == "/api/cors/sessions") {
        send_text(client_fd, 200, "OK", "application/json", obs_store_.list_sessions_json(), config_.cors_origin);
        return;
    }

    if (method == "GET" && path.rfind("/api/cors/session/", 0) == 0) {
        std::string rest = path.substr(std::strlen("/api/cors/session/"));
        size_t slash = rest.find('/');
        if (slash != std::string::npos) {
            std::string sid = rest.substr(0, slash);
            std::string action = rest.substr(slash + 1);
            if (action == "query") {
                std::string fs_s = query_param(query, "from_sim");
                std::string ts_s = query_param(query, "to_sim");
                double from_sim = -1.0, to_sim = -1.0;
                try { if (!fs_s.empty()) from_sim = std::stod(fs_s); } catch (...) {}
                try { if (!ts_s.empty()) to_sim = std::stod(ts_s); } catch (...) {}
                std::string ent = query_param(query, "entity");
                std::string sub = query_param(query, "subsystem");
                send_text(client_fd, 200, "OK", "application/json",
                          obs_store_.query_events_json(sid, from_sim, to_sim, ent, sub), config_.cors_origin);
                return;
            }
            if (action == "export") {
                send_text(client_fd, 200, "OK", "application/json",
                          obs_store_.export_session_json(sid), config_.cors_origin);
                return;
            }
            if (action.rfind("file/", 0) == 0) {
                std::string rel = action.substr(5);
                std::vector<uint8_t> bytes;
                std::string mime;
                if (obs_store_.read_session_file(sid, rel, bytes, mime)) {
                    send_http(client_fd, 200, "OK", mime, bytes.data(), bytes.size(), config_.cors_origin);
                } else {
                    send_text(client_fd, 404, "Not Found", "application/json",
                              "{\"ok\":false,\"code\":\"FILE_NOT_FOUND\"}", config_.cors_origin);
                }
                return;
            }
        }
    }

    // SICS v2.0 — Spatial Intelligence & Construction System API (/api/sics/*)
    auto extract_json_f = [&](const std::string& src, const std::string& key, float def_v) -> float {
        const std::string pat = "\"" + key + "\"";
        size_t pos = src.find(pat);
        if (pos == std::string::npos) return def_v;
        pos = src.find(':', pos + pat.size());
        if (pos == std::string::npos) return def_v;
        try { return std::stof(src.substr(pos + 1)); } catch (...) { return def_v; }
    };
    auto extract_json_s = [&](const std::string& src, const std::string& key, const std::string& def_v) -> std::string {
        const std::string pat = "\"" + key + "\"";
        size_t pos = src.find(pat);
        if (pos == std::string::npos) return def_v;
        pos = src.find(':', pos + pat.size());
        if (pos == std::string::npos) return def_v;
        size_t q1 = src.find('"', pos + 1);
        if (q1 == std::string::npos) return def_v;
        size_t q2 = src.find('"', q1 + 1);
        if (q2 == std::string::npos) return def_v;
        return src.substr(q1 + 1, q2 - q1 - 1);
    };
    static std::mutex sics_mtx;
    static sics::SicsWorldModel sics_session_model;
    static bool sics_session_ready = false;
    auto ensure_sics_locked = [&]() {
        if (!sics_session_ready) {
            sics_session_model.populate_cuanda_modern_house();
            sics_session_ready = true;
        }
    };

    if (method == "GET" && path == "/api/sics/report") {
        std::lock_guard<std::mutex> lk(sics_mtx);
        ensure_sics_locked();
        send_text(client_fd, 200, "OK", "application/json", sics_session_model.summary_json(), config_.cors_origin);
        return;
    }

    if (method == "GET" && path == "/api/sics/inspect_space") {
        std::string room_id = "F0_Living";
        const size_t rpos = query.find("room=");
        if (rpos != std::string::npos) {
            size_t rend = query.find('&', rpos + 5);
            room_id = query.substr(rpos + 5, rend == std::string::npos ? std::string::npos : rend - (rpos + 5));
        }
        std::lock_guard<std::mutex> lk(sics_mtx);
        ensure_sics_locked();
        send_text(client_fd, 200, "OK", "application/json", sics_session_model.inspect_space_json(room_id), config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/sics/find_space") {
        const std::string room_id = extract_json_s(body, "room_id", "F0_Living");
        const float w = extract_json_f(body, "width", 1.0f);
        const float d = extract_json_f(body, "depth", 1.0f);
        const float h = extract_json_f(body, "height", 0.85f);
        std::lock_guard<std::mutex> lk(sics_mtx);
        ensure_sics_locked();
        send_text(client_fd, 200, "OK", "application/json", sics_session_model.find_available_space_json(room_id, w, d, h), config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/sics/plan_staircase") {
        sics::StairPlanRequest req;
        req.y_bottom = extract_json_f(body, "y_bottom", 0.20f);
        req.y_top = extract_json_f(body, "y_top", 3.40f);
        req.avail_length = extract_json_f(body, "avail_length", 5.00f);
        req.avail_width = extract_json_f(body, "avail_width", 1.80f);
        const auto plan = sics::SicsWorldModel::plan_staircase(req);
        std::ostringstream out;
        out << "{\"feasible\":" << (plan.feasible ? "true" : "false")
            << ",\"layout\":\"" << plan.layout << "\""
            << ",\"step_count\":" << plan.step_count
            << ",\"step_rise\":" << plan.step_rise
            << ",\"step_run\":" << plan.step_run
            << ",\"total_run\":" << plan.total_run
            << ",\"required_opening_length\":" << plan.required_opening_length
            << ",\"required_opening_width\":" << plan.required_opening_width
            << ",\"reason\":\"" << plan.reason << "\"}";
        send_text(client_fd, 200, "OK", "application/json", out.str(), config_.cors_origin);
        return;
    }

    if (method == "POST" && path == "/api/sics/tool") {
        const std::string op = extract_json_s(body, "tool", "");
        std::lock_guard<std::mutex> lk(sics_mtx);
        ensure_sics_locked();
        if (op == "inspect_space") {
            const std::string room_id = extract_json_s(body, "room_id", "F0_Living");
            send_text(client_fd, 200, "OK", "application/json", sics_session_model.inspect_space_json(room_id), config_.cors_origin);
            return;
        }
        if (op == "find_available_space") {
            const std::string room_id = extract_json_s(body, "room_id", "F0_Living");
            const float w = extract_json_f(body, "width", 1.0f);
            const float d = extract_json_f(body, "depth", 1.0f);
            send_text(client_fd, 200, "OK", "application/json", sics_session_model.find_available_space_json(room_id, w, d, 0.85f), config_.cors_origin);
            return;
        }
        if (op == "place_object") {
            const std::string id = extract_json_s(body, "id", "AI_Prop");
            const std::string type = extract_json_s(body, "type", "chair");
            const std::string room_id = extract_json_s(body, "room_id", "F0_Living");
            const int fl = static_cast<int>(extract_json_f(body, "floor_index", 0.0f));
            const float x = extract_json_f(body, "x", -53.5f);
            const float y = extract_json_f(body, "y", fl == 0 ? 0.20f : 3.40f);
            const float z = extract_json_f(body, "z", 2.0f);
            const float w = extract_json_f(body, "width", 0.6f);
            const float h = extract_json_f(body, "height", 0.8f);
            const float d = extract_json_f(body, "depth", 0.6f);
            sics_session_model.add_object({id, type, room_id, "", fl,
                {x - w * 0.5f, y, z - d * 0.5f, x + w * 0.5f, y + h, z + d * 0.5f},
                {}, false, false, true, 0.0f});
            const auto rep = sics_session_model.validate();
            if (rep.status != sics::ValidationStatus::Pass) {
                sics_session_model.undo_last_object();
                send_text(client_fd, 200, "OK", "application/json",
                          "{\"ok\":false,\"status\":\"REJECTED\",\"rolled_back\":true,\"validation\":" + rep.to_json() + "}",
                          config_.cors_origin);
                return;
            }
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"status\":\"APPLIED\",\"id\":\"" + id + "\",\"validation\":" + rep.to_json() + "}",
                      config_.cors_origin);
            return;
        }
        if (op == "undo_transaction") {
            const bool undone = sics_session_model.undo_last_object();
            send_text(client_fd, 200, "OK", "application/json",
                      std::string("{\"ok\":") + (undone ? "true" : "false") + ",\"tool\":\"undo_transaction\"}",
                      config_.cors_origin);
            return;
        }
        if (op == "reset") {
            sics_session_model.populate_cuanda_modern_house();
            send_text(client_fd, 200, "OK", "application/json",
                      "{\"ok\":true,\"status\":\"RESET\",\"validation\":" + sics_session_model.validate().to_json() + "}",
                      config_.cors_origin);
            return;
        }
        send_text(client_fd, 200, "OK", "application/json", sics_session_model.summary_json(), config_.cors_origin);
        return;
    }

    // Engine AI / Developer Diagnostics API (/api/eai/*)
    if (method == "GET" && path == "/api/eai/status") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = build_eai_status_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "GET" && path == "/api/eai/slots") {
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = build_eai_slots_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "GET" && path == "/api/eai/events") {
        uint64_t since = 0;
        if (size_t sp = query.find("since="); sp != std::string::npos) {
            try { since = std::stoull(query.substr(sp + 6)); } catch (...) { since = 0; }
        }
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            payload = bus_.history_to_json(since);
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    // Dev-tools gated endpoints (BUG-008)
    if (method == "POST" && path == "/api/reload") {
        if (!config_.dev_tools) {
            send_text(client_fd, 403, "Forbidden", "application/json",
                      "{\"ok\":false,\"code\":\"DEV_TOOLS_DISABLED\",\"hint\":\"Start server with --dev-tools\"}",
                      config_.cors_origin);
            return;
        }
        std::string payload;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            scene_ = WorldScene::build_phase0_test_grounds(config_.repo_root);
            register_scene_slots_locked();
            npcs_.init_test_grounds_npcs(scene_, &slots_);
            scene_epoch_++;
            bus_.emit("SCENE_RELOADED", sim_time_, "dev_tools", scene_.name, "{}");
            payload = build_scene_json_locked();
        }
        send_text(client_fd, 200, "OK", "application/json", payload, config_.cors_origin);
        return;
    }

    if (method == "GET" && path == "/api/software.ppm") {
        if (!config_.dev_tools) {
            send_text(client_fd, 403, "Forbidden", "application/json",
                      "{\"ok\":false,\"code\":\"DEV_TOOLS_DISABLED\",\"hint\":\"Start server with --dev-tools\"}",
                      config_.cors_origin);
            return;
        }
        std::ostringstream ppm;
        {
            std::lock_guard<std::mutex> lock(sim_mtx_);
            SoftwareRasterizer rast(320, 180);
            rast.render(scene_, player_);
            ppm << "P6\n" << rast.width() << " " << rast.height() << "\n255\n";
            const auto& rgb = rast.rgb_buffer();
            ppm.write(reinterpret_cast<const char*>(rgb.data()), static_cast<std::streamsize>(rgb.size()));
        }
        send_text(client_fd, 200, "OK", "image/x-portable-pixmap", ppm.str(), config_.cors_origin);
        return;
    }

    send_text(client_fd, 404, "Not Found", "application/json",
              "{\"ok\":false,\"code\":\"NOT_FOUND\"}", config_.cors_origin);
}

int EngineServer::run() {
    ::signal(SIGPIPE, SIG_IGN);

    int server_fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (server_fd < 0) return 1;
    int opt = 1;
    ::setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(config_.port);
    if (::inet_pton(AF_INET, config_.host.c_str(), &addr.sin_addr) <= 0) {
        addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    }
    if (::bind(server_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
        ::close(server_fd);
        return 1;
    }
    if (::listen(server_fd, 64) < 0) {
        ::close(server_fd);
        return 1;
    }

    // Launch authoritative 60Hz C++20 simulation thread!
    running_.store(true);
    sim_thread_ = std::thread(&EngineServer::sim_loop, this);

    AuditReport rep;
    size_t npc_count = 0;
    {
        std::lock_guard<std::mutex> lock(sim_mtx_);
        rep = SceneAuditor::audit(scene_);
        npc_count = npcs_.agents().size();
    }

    std::cout << "[CUANDA][ENGINE] Cúanda Engine v0.4 (C++20 Authoritative 60Hz) em http://"
              << config_.host << ":" << config_.port << "\n"
              << "[CUANDA][ENGINE] Cena: " << scene_.name
              << " | Entidades: " << rep.entity_count
              << " | GLB: " << rep.glb_mesh_count
              << " | NPCs: " << npc_count
              << " | DevTools: " << (config_.dev_tools ? "ON" : "OFF")
              << " | CORS: " << (config_.cors_origin.empty() ? "same-origin" : config_.cors_origin)
              << " | Auditoria: " << (rep.passed() ? "APROVADA" : "COM ERROS")
              << std::endl;

    while (running_.load()) {
        int client_fd = ::accept(server_fd, nullptr, nullptr);
        if (client_fd < 0) continue;
        handle_client(client_fd);
        ::close(client_fd);
    }

    ::close(server_fd);
    return 0;
}

} // namespace cuanda
