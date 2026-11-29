#include "cuanda/server.hpp"
#include "cuanda/auditor.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/rasterizer.hpp"
#include "cuanda/texture_baker.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <chrono>
#include <csignal>
#include <cstring>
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
    const std::string& cache_ctrl = "no-store"
) {
    std::ostringstream hdr;
    hdr << "HTTP/1.1 " << status << " " << status_text << "\r\n"
        << "Content-Type: " << content_type << "\r\n"
        << "Content-Length: " << len << "\r\n"
        << "Access-Control-Allow-Origin: *\r\n"
        << "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        << "Access-Control-Allow-Headers: Content-Type\r\n"
        << "Cache-Control: " << cache_ctrl << "\r\n"
        << "Connection: close\r\n\r\n";
    std::string h = hdr.str();
    send_all(fd, h.data(), h.size());
    if (len > 0) send_all(fd, data, len);
}

void send_text(int fd, int st, const std::string& st_txt, const std::string& ct, const std::string& body) {
    send_http(fd, st, st_txt, ct, body.data(), body.size());
}

} // namespace

EngineServer::EngineServer(const EngineRuntimeConfig& config)
    : config_(config),
      scene_(WorldScene::build_phase0_test_grounds(config.repo_root)) {
    CuandaGameplayState g = cuanda_rust_gameplay_init();
    kwanza_balance_ = g.kwanza_balance;
    energy_ = g.needs.energy;
    hunger_ = g.needs.hunger;
    hydration_ = g.needs.hydration;
    wanted_level_ = g.wanted_level;

    player_.position = scene_.spawn_pos;
    player_.yaw = scene_.spawn_yaw;
    npcs_.init_test_grounds_npcs(scene_);

    PlayerInput idle{};
    idle.yaw = player_.yaw;
    idle.pitch = player_.pitch;
    for (int i = 0; i < 4; ++i) {
        physics_.step(player_, scene_, idle, 1.0f / 60.0f);
    }
}

std::string EngineServer::build_scene_json() const {
    AuditReport audit = SceneAuditor::audit(scene_);
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(4);
    ss << "{\"name\":\"" << json_escape(scene_.name) << "\""
       << ",\"engine\":\"Cuanda Engine v0.3 (C++20 Core + AI Nav/NPC + Rust ABI v" << cuanda_core_abi_version() << ")\""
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
        if (m > 0) ss << ",";
        ss << "{\"name\":\"" << json_escape(mesh.name) << "\""
           << ",\"vertex_count\":" << mesh.vertices.size()
           << ",\"triangle_count\":" << (mesh.indices.size() / 3)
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
           << ",\"name\":\"" << json_escape(a.name) << "\""
           << ",\"role\":\"" << json_escape(a.role) << "\""
           << ",\"pos\":[" << a.position.x << "," << a.position.y << "," << a.position.z << "]"
           << ",\"yaw\":" << a.yaw
           << ",\"walk_speed\":" << a.walk_speed
           << ",\"shirt\":[" << a.shirt_color.x << "," << a.shirt_color.y << "," << a.shirt_color.z << "]"
           << ",\"pants\":[" << a.pants_color.x << "," << a.pants_color.y << "," << a.pants_color.z << "]"
           << ",\"skin\":[" << a.skin_color.x << "," << a.skin_color.y << "," << a.skin_color.z << "]"
           << ",\"speech\":\"" << json_escape(a.speech_line) << "\"}";
    }
    ss << "]}";
    return ss.str();
}

std::string EngineServer::build_state_json() const {
    CuandaSectorCoord sec = cuanda_rust_world_to_sector(player_.position.x, player_.position.z);
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(4);
    ss << "{"
       << "\"tick\":" << tick_count_
       << ",\"tick_us\":" << last_tick_us_
       << ",\"player\":{"
       << "\"pos\":[" << player_.position.x << "," << player_.position.y << "," << player_.position.z << "]"
       << ",\"eye\":[" << player_.eye_position().x << "," << player_.eye_position().y << "," << player_.eye_position().z << "]"
       << ",\"vel\":[" << player_.velocity.x << "," << player_.velocity.y << "," << player_.velocity.z << "]"
       << ",\"yaw\":" << player_.yaw
       << ",\"pitch\":" << player_.pitch
       << ",\"grounded\":" << (player_.grounded ? "true" : "false")
       << ",\"climbing\":" << (player_.climbing ? "true" : "false")
       << ",\"posture\":" << static_cast<int>(player_.posture)
       << ",\"focused_id\":" << player_.focused_entity_id
       << ",\"focused_label\":\"" << json_escape(player_.focused_label) << "\""
       << ",\"last_event\":\"" << json_escape(player_.last_event) << "\""
       << "}"
       << ",\"sector\":{\"x\":" << sec.sector_x << ",\"z\":" << sec.sector_z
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
       << "}}";
    return ss.str();
}

void EngineServer::apply_input_json(const std::string& body) {
    PlayerInput in{};
    in.move_forward = clampf(extract_json_float(body, "forward", 0.0f), -1.0f, 1.0f);
    in.move_right   = clampf(extract_json_float(body, "right", 0.0f),   -1.0f, 1.0f);
    in.yaw          = extract_json_float(body, "yaw", player_.yaw);
    in.pitch        = extract_json_float(body, "pitch", player_.pitch);
    in.sprint       = extract_json_bool(body, "sprint", false);
    in.jump_pressed = extract_json_bool(body, "jump", false);
    in.interact     = extract_json_bool(body, "interact", false);
    float dt        = clampf(extract_json_float(body, "dt", 1.0f / 60.0f), 0.002f, 0.05f);

    auto t0 = std::chrono::steady_clock::now();
    physics_.step(player_, scene_, in, dt);
    npcs_.step(scene_, player_, dt);
    CuandaGameplayState g{kwanza_balance_, wanted_level_, 0, {energy_, hunger_, hydration_, 100.0f, 100.0f}};
    cuanda_rust_gameplay_tick(&g, dt, in.sprint ? 1u : 0u);
    energy_ = g.needs.energy; hunger_ = g.needs.hunger; hydration_ = g.needs.hydration;
    auto t1 = std::chrono::steady_clock::now();
    last_tick_us_ = std::chrono::duration<double, std::micro>(t1 - t0).count();
    ++tick_count_;
}

void EngineServer::handle_client(int client_fd) {
    char buf[8192];
    ssize_t n = ::recv(client_fd, buf, sizeof(buf) - 1, 0);
    if (n <= 0) return;
    buf[n] = '\0';
    std::string req(buf, static_cast<size_t>(n));

    size_t hdr_end = req.find("\r\n\r\n");
    std::string head = (hdr_end != std::string::npos) ? req.substr(0, hdr_end) : req;
    std::string body = (hdr_end != std::string::npos) ? req.substr(hdr_end + 4) : "";

    size_t cl_pos = head.find("Content-Length:");
    if (cl_pos == std::string::npos) cl_pos = head.find("content-length:");
    if (cl_pos != std::string::npos) {
        size_t cl = static_cast<size_t>(std::atoi(head.c_str() + cl_pos + 15));
        while (body.size() < cl && body.size() < 65536) {
            ssize_t m = ::recv(client_fd, buf, sizeof(buf) - 1, 0);
            if (m <= 0) break;
            body.append(buf, static_cast<size_t>(m));
        }
    }

    std::istringstream line_ss(head);
    std::string method, path;
    line_ss >> method >> path;
    if (size_t q = path.find('?'); q != std::string::npos) path = path.substr(0, q);

    if (method == "OPTIONS") {
        send_text(client_fd, 204, "No Content", "text/plain", "");
        return;
    }

    if (method == "GET" && (path == "/" || path == "/index.html")) {
        std::string html;
        if (read_file_str(config_.repo_root + "/engine/viewer/index.html", html)) {
            send_text(client_fd, 200, "OK", "text/html; charset=utf-8", html);
        } else {
            send_text(client_fd, 500, "Internal Server Error", "text/plain", "viewer/index.html not found");
        }
        return;
    }

    if (method == "GET" && path == "/renderer.js") {
        std::string js;
        if (read_file_str(config_.repo_root + "/engine/viewer/renderer.js", js)) {
            send_text(client_fd, 200, "OK", "application/javascript; charset=utf-8", js);
        } else {
            send_text(client_fd, 404, "Not Found", "text/plain", "renderer.js not found");
        }
        return;
    }

    if (method == "GET" && path.rfind("/api/tex/", 0) == 0 && path.size() > 13 &&
        path.substr(path.size() - 4) == ".bmp") {
        std::string mat = path.substr(9, path.size() - 13);
        std::vector<uint8_t> bmp;
        if (TextureBaker::bake_bmp(mat, bmp)) {
            send_http(client_fd, 200, "OK", "image/bmp", bmp.data(), bmp.size(), "public, max-age=3600");
        } else {
            send_text(client_fd, 404, "Not Found", "application/json", "{\"error\":\"unknown_material\"}");
        }
        return;
    }

    if (method == "GET" && path == "/api/scene") {
        send_text(client_fd, 200, "OK", "application/json", build_scene_json());
        return;
    }

    if (method == "GET" && path == "/api/audit") {
        AuditReport rep = SceneAuditor::audit(scene_);
        send_text(client_fd, 200, "OK", "application/json", rep.to_json());
        return;
    }

    if (method == "GET" && path == "/api/state") {
        send_text(client_fd, 200, "OK", "application/json", build_state_json());
        return;
    }

    if (method == "POST" && path == "/api/sync") {
        auto t0 = std::chrono::steady_clock::now();
        player_.position.x = extract_json_float(body, "x", player_.position.x);
        player_.position.y = extract_json_float(body, "y", player_.position.y);
        player_.position.z = extract_json_float(body, "z", player_.position.z);
        player_.yaw        = extract_json_float(body, "yaw", player_.yaw);
        player_.pitch      = extract_json_float(body, "pitch", player_.pitch);
        bool sprint        = extract_json_bool(body, "sprint", false);
        bool resting       = extract_json_bool(body, "resting", false);
        float dt           = clampf(extract_json_float(body, "dt", 0.25f), 0.01f, 1.0f);
        int64_t bonus_kz   = static_cast<int64_t>(extract_json_float(body, "bonus_kz", 0.0f));

        CuandaGameplayState g{kwanza_balance_, wanted_level_, 0, {energy_, hunger_, hydration_, 100.0f, 100.0f}};
        if (bonus_kz != 0) cuanda_rust_apply_transaction(&g, bonus_kz);
        cuanda_rust_gameplay_tick(&g, dt, sprint ? 1u : 0u);
        if (resting) g.needs.energy = std::min(100.0f, g.needs.energy + 6.5f * dt);
        kwanza_balance_ = g.kwanza_balance;
        energy_ = g.needs.energy; hunger_ = g.needs.hunger; hydration_ = g.needs.hydration;

        auto t1 = std::chrono::steady_clock::now();
        last_tick_us_ = std::chrono::duration<double, std::micro>(t1 - t0).count();
        ++tick_count_;
        send_text(client_fd, 200, "OK", "application/json", build_state_json());
        return;
    }

    if (method == "POST" && path == "/api/input") {
        apply_input_json(body);
        send_text(client_fd, 200, "OK", "application/json", build_state_json());
        return;
    }

    if (method == "POST" && path == "/api/reload") {
        scene_ = WorldScene::build_phase0_test_grounds(config_.repo_root);
        npcs_.init_test_grounds_npcs(scene_);
        send_text(client_fd, 200, "OK", "application/json", build_scene_json());
        return;
    }

    if (method == "POST" && path == "/api/reset") {
        player_ = PlayerState{};
        player_.position = scene_.spawn_pos;
        player_.yaw = scene_.spawn_yaw;
        player_.last_event = "Jogador reposto no ponto inicial.";
        send_text(client_fd, 200, "OK", "application/json", build_state_json());
        return;
    }

    if (method == "GET" && path == "/api/software.ppm") {
        SoftwareRasterizer rast(320, 180);
        rast.render(scene_, player_);
        std::ostringstream ppm;
        ppm << "P6\n" << rast.width() << " " << rast.height() << "\n255\n";
        const auto& rgb = rast.rgb_buffer();
        ppm.write(reinterpret_cast<const char*>(rgb.data()), static_cast<std::streamsize>(rgb.size()));
        send_text(client_fd, 200, "OK", "image/x-portable-pixmap", ppm.str());
        return;
    }

    send_text(client_fd, 404, "Not Found", "application/json", "{\"error\":\"not_found\"}");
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
        addr.sin_addr.s_addr = INADDR_ANY;
    }
    if (::bind(server_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
        ::close(server_fd);
        return 1;
    }
    if (::listen(server_fd, 64) < 0) {
        ::close(server_fd);
        return 1;
    }

    AuditReport rep = SceneAuditor::audit(scene_);
    std::cout << "[CUANDA][ENGINE] Cúanda Engine v0.3 em http://"
              << config_.host << ":" << config_.port << "\n"
              << "[CUANDA][ENGINE] Cena: " << scene_.name
              << " | Entidades: " << rep.entity_count
              << " | GLB: " << rep.glb_mesh_count
              << " | NPCs: " << npcs_.agents().size()
              << " | Auditoria: " << (rep.passed() ? "APROVADA" : "COM ERROS")
              << " (" << rep.error_count << " erros, " << rep.warning_count << " avisos)"
              << std::endl;

    while (true) {
        int client_fd = ::accept(server_fd, nullptr, nullptr);
        if (client_fd < 0) continue;
        handle_client(client_fd);
        ::close(client_fd);
    }

    ::close(server_fd);
    return 0;
}

} // namespace cuanda
