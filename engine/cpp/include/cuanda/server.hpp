#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/physics.hpp"
#include <cstdint>
#include <string>

namespace cuanda {

struct EngineRuntimeConfig {
    std::string host = "0.0.0.0";
    uint16_t port = 8080;
    std::string repo_root = ".";
};

// Native POSIX HTTP server running the C++20 simulation at 60 Hz and serving:
//   GET  /                  -> WebGL2 PSX-modernized live viewport (engine/viewer/index.html)
//   GET  /renderer.js       -> WebGL2 renderer script
//   GET  /api/scene         -> Static handcrafted scene + parsed GLB vertex/normal/index arrays
//   GET  /api/state         -> Live player physics, coordinates, telemetry, sector & gameplay state
//   POST /api/input         -> Real-time movement/jump/climb/interact controls + dt step
//   POST /api/reset         -> Reset player to spawn
//   GET  /api/software.ppm  -> On-demand C++ headless software-rasterized frame
class EngineServer {
public:
    explicit EngineServer(const EngineRuntimeConfig& config);
    int run();

private:
    EngineRuntimeConfig config_;
    WorldScene scene_;
    PhysicsWorld physics_;
    PlayerState player_;
    PlayerInput latest_input_;
    uint64_t tick_count_ = 0;
    double last_tick_us_ = 0.0;
    int64_t kwanza_balance_ = 25000; // Initial gameplay balance (Kz)
    float energy_ = 100.0f;
    float hunger_ = 85.0f;
    float hydration_ = 90.0f;
    uint8_t wanted_level_ = 0;

    std::string build_scene_json() const;
    std::string build_state_json() const;
    void apply_input_json(const std::string& body);
    void handle_client(int client_fd);
};

} // namespace cuanda
