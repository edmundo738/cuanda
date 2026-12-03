#pragma once

#include "cuanda/ecs.hpp"
#include "cuanda/event_bus.hpp"
#include "cuanda/interaction.hpp"
#include "cuanda/npc.hpp"
#include "cuanda/observability.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rhi.hpp"
#include "cuanda/smart_object.hpp"

#include <atomic>
#include <cstdint>
#include <mutex>
#include <string>
#include <thread>

namespace cuanda {

struct EngineRuntimeConfig {
    std::string host = "127.0.0.1"; // BUG-008: safe localhost default; pass --host 0.0.0.0 explicitly when needed
    uint16_t port = 8080;
    std::string repo_root = ".";
    std::string cors_origin = "";   // BUG-008: no wildcard '*' by default; pass --cors-origin explicitly if needed
    bool dev_tools = false;         // BUG-008: gates /api/reload & debug endpoints
};

class EngineServer {
public:
    explicit EngineServer(const EngineRuntimeConfig& config);
    ~EngineServer();
    int run();

private:
    static constexpr size_t kMaxPayloadBytes = 65536; // 64 KiB hard limit (BUG-008)

    EngineRuntimeConfig config_;
    WorldScene scene_;
    SmartObjectRegistry slots_;
    EventBus bus_;
    PhysicsWorld physics_;
    NpcSystem npcs_;
    ObservabilityStore obs_store_;
    PlayerState player_;

    mutable std::mutex sim_mtx_;
    std::atomic<bool> running_{false};
    std::thread sim_thread_;

    // Latest player input submitted by viewer (edge flags latched so 60Hz loop never drops a keypress)
    PlayerInput live_input_{};
    bool latched_jump_ = false;
    bool latched_interact_ = false;
    bool latched_stand_ = false;
    std::chrono::steady_clock::time_point last_input_at_{};

    uint64_t tick_count_ = 0;
    uint32_t scene_epoch_ = 1; // Incremented ONLY on explicit scene reload / save load (authorized reset)
    double sim_time_ = 0.0;
    double last_tick_us_ = 0.0;
    VisualStylePreset visual_style_ = VisualStylePreset::ModernPbr;

    int64_t kwanza_balance_ = 25000;
    float energy_ = 100.0f;
    float hunger_ = 88.0f;
    float hydration_ = 92.0f;
    uint8_t wanted_level_ = 0;

    void register_scene_slots_locked();
    void step_simulation_locked(float dt);
    void sim_loop();

    std::string build_scene_json_locked() const;
    std::string build_state_json_locked() const;
    std::string build_eai_status_json_locked() const;
    std::string build_eai_slots_json_locked() const;
    void apply_input_json_locked(const std::string& body, bool step_immediately);
    std::string handle_action_json_locked(const std::string& body);
    void handle_client(int client_fd);
};

} // namespace cuanda
