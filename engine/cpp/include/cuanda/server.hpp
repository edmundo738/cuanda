#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/npc.hpp"
#include "cuanda/physics.hpp"
#include <cstdint>
#include <string>

namespace cuanda {

struct EngineRuntimeConfig {
    std::string host = "0.0.0.0";
    uint16_t port = 8080;
    std::string repo_root = ".";
};

class EngineServer {
public:
    explicit EngineServer(const EngineRuntimeConfig& config);
    int run();

private:
    EngineRuntimeConfig config_;
    WorldScene scene_;
    PhysicsWorld physics_;
    NpcSystem npcs_;
    PlayerState player_;
    uint64_t tick_count_ = 0;
    double last_tick_us_ = 0.0;
    int64_t kwanza_balance_ = 25000;
    float energy_ = 100.0f;
    float hunger_ = 88.0f;
    float hydration_ = 92.0f;
    uint8_t wanted_level_ = 0;

    std::string build_scene_json() const;
    std::string build_state_json() const;
    void apply_input_json(const std::string& body);
    void handle_client(int client_fd);
};

} // namespace cuanda
