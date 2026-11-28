#include "cuanda/server.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/rasterizer.hpp"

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
    try {
        return std::stof(body.substr(pos));
    } catch (...) {
        return fallback;
    }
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

void send_http(
    int fd,
    int status,
    const std::string& status_text,
    const std::string& content_type,
    const std::string& body
) {
    std::ostringstream hdr;
    hdr << "HTTP/1.1 " << status << " " << status_text << "\r\n"
        << "Content-Type: " << content_type << "\r\n"
        << "Content-Length: " << body.size() << "\r\n"
        << "Access-Control-Allow-Origin: *\r\n"
        << "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        << "Access-Control-Allow-Headers: Content-Type\r\n"
        << "Cache-Control: no-store\r\n"
        << "Connection: close\r\n\r\n";
    std::string header_str = hdr.str();
    ssize_t unused1 = ::send(fd, header_str.data(), header_str.size(), MSG_NOSIGNAL);
    ssize_t unused2 = ::send(fd, body.data(), body.size(), MSG_NOSIGNAL);
    (void)unused1;
    (void)unused2;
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

    // Land player cleanly on spawn
    PlayerInput idle{};
    idle.yaw = player_.yaw;
    idle.pitch = player_.pitch;
    for (int i = 0; i < 4; ++i) {
        physics_.step(player_, scene_, idle, 1.0f / 60.0f);
    }
}

std::string EngineServer::build_scene_json() const {
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(4);
    ss << "{\"name\":\"" << json_escape(scene_.name) << "\",";
    ss << "\"engine\":\"Cuanda Engine v0.1 (C++20 Core + Rust FFI ABI v"
       << cuanda_core_abi_version() << ")\",";
    ss << "\"entities\":[";
    for (size_t i = 0; i < scene_.entities.size(); ++i) {
        const auto& e = scene_.entities[i];
        if (i > 0) ss << ",";
        ss << "{\"id\":" << e.id
           << ",\"name\":\"" << json_escape(e.name) << "\""
           << ",\"tag\":\"" << json_escape(e.tag) << "\""
           << ",\"kind\":" << static_cast<int>(e.kind)
           << ",\"pos\":[" << e.position.x << "," << e.position.y << "," << e.position.z << "]"
           << ",\"size\":[" << e.size.x << "," << e.size.y << "," << e.size.z << "]"
           << ",\"color\":[" << e.color.x << "," << e.color.y << "," << e.color.z << "]"
           << ",\"solid\":" << (e.solid ? "true" : "false")
           << ",\"climbable\":" << (e.climbable ? "true" : "false")
           << ",\"interactable\":" << (e.interactable ? "true" : "false")
           << ",\"state_open\":" << (e.state_open ? "true" : "false")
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
        ss << "],\"indices\":[";
        for (size_t k = 0; k < mesh.indices.size(); ++k) {
            if (k > 0) ss << ",";
            ss << mesh.indices[k];
        }
        ss << "]}";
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
       << ",\"backend\":\"cpp_abi_fallback (rustc indisponivel na sandbox)\""
#endif
       << "}"
       << ",\"doors\":[";
    bool first_door = true;
    for (const auto& e : scene_.entities) {
        if (e.kind == EntityKind::Door) {
            if (!first_door) ss << ",";
            first_door = false;
            ss << "{\"id\":" << e.id << ",\"open\":" << (e.state_open ? "true" : "false") << "}";
        }
    }
    ss << "]}";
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

    CuandaGameplayState g{};
    g.kwanza_balance = kwanza_balance_;
    g.wanted_level = wanted_level_;
    g.needs = CuandaNeeds{energy_, hunger_, hydration_, 100.0f, 100.0f};
    cuanda_rust_gameplay_tick(&g, dt, (in.sprint && (std::fabs(in.move_forward) > 0.1f || std::fabs(in.move_right) > 0.1f)) ? 1u : 0u);
    energy_ = g.needs.energy;
    hunger_ = g.needs.hunger;
    hydration_ = g.needs.hydration;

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

    // Read remaining POST body if Content-Length exceeds initial recv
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

    // Strip query string
    if (size_t q = path.find('?'); q != std::string::npos) {
        path = path.substr(0, q);
    }

    if (method == "OPTIONS") {
        send_http(client_fd, 204, "No Content", "text/plain", "");
        return;
    }

    if (method == "GET" && (path == "/" || path == "/index.html")) {
        std::string html;
        if (read_file_str(config_.repo_root + "/engine/viewer/index.html", html)) {
            send_http(client_fd, 200, "OK", "text/html; charset=utf-8", html);
        } else {
            send_http(client_fd, 500, "Internal Server Error", "text/plain", "viewer/index.html not found");
        }
        return;
    }

    if (method == "GET" && path == "/renderer.js") {
        std::string js;
        if (read_file_str(config_.repo_root + "/engine/viewer/renderer.js", js)) {
            send_http(client_fd, 200, "OK", "application/javascript; charset=utf-8", js);
        } else {
            send_http(client_fd, 404, "Not Found", "text/plain", "renderer.js not found");
        }
        return;
    }

    if (method == "GET" && path == "/api/scene") {
        send_http(client_fd, 200, "OK", "application/json", build_scene_json());
        return;
    }

    if (method == "GET" && path == "/api/state") {
        send_http(client_fd, 200, "OK", "application/json", build_state_json());
        return;
    }

    if (method == "POST" && path == "/api/input") {
        apply_input_json(body);
        send_http(client_fd, 200, "OK", "application/json", build_state_json());
        return;
    }

    if (method == "POST" && path == "/api/reset") {
        player_ = PlayerState{};
        player_.last_event = "Jogador reposto no ponto inicial.";
        send_http(client_fd, 200, "OK", "application/json", build_state_json());
        return;
    }

    if (method == "GET" && path == "/api/software.ppm") {
        SoftwareRasterizer rast(320, 180);
        rast.render(scene_, player_);
        std::ostringstream ppm;
        ppm << "P6\n" << rast.width() << " " << rast.height() << "\n255\n";
        const auto& rgb = rast.rgb_buffer();
        ppm.write(reinterpret_cast<const char*>(rgb.data()), static_cast<std::streamsize>(rgb.size()));
        send_http(client_fd, 200, "OK", "image/x-portable-pixmap", ppm.str());
        return;
    }

    send_http(client_fd, 404, "Not Found", "application/json", "{\"error\":\"not_found\"}");
}

int EngineServer::run() {
    ::signal(SIGPIPE, SIG_IGN);

    int server_fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (server_fd < 0) {
        std::cerr << "[CUANDA][ERR] Falha ao criar socket.\n";
        return 1;
    }

    int opt = 1;
    ::setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(config_.port);
    if (::inet_pton(AF_INET, config_.host.c_str(), &addr.sin_addr) <= 0) {
        addr.sin_addr.s_addr = INADDR_ANY;
    }

    if (::bind(server_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
        std::cerr << "[CUANDA][ERR] Falha no bind em " << config_.host << ":" << config_.port << "\n";
        ::close(server_fd);
        return 1;
    }

    if (::listen(server_fd, 32) < 0) {
        std::cerr << "[CUANDA][ERR] Falha no listen.\n";
        ::close(server_fd);
        return 1;
    }

    std::cout << "[CUANDA][ENGINE] Cúanda Engine v0.1 (C++20 Core) ativo em http://"
              << config_.host << ":" << config_.port << "\n"
              << "[CUANDA][ENGINE] Cena: " << scene_.name
              << " | Entidades: " << scene_.entities.size()
              << " | Malhas GLB carregadas: " << scene_.meshes.size() << std::endl;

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
