// Cúanda Engine — Standalone Native PC Executable (No browser, no HTTP server required)
// Uses C++20 Simulation Core + IRenderBackend (Vulkan 1.3 / SDL3 on Native PC, SoftwareCPU fallback)

#include "cuanda/ecs.hpp"
#include "cuanda/event_bus.hpp"
#include "cuanda/interaction.hpp"
#include "cuanda/npc.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rhi.hpp"
#include "cuanda/smart_object.hpp"

#include <iostream>
#include <string>

int main(int argc, char** argv) {
    using namespace cuanda;

    RenderBackendKind requested = default_native_backend_kind();
    VisualStylePreset style = VisualStylePreset::ModernPbr;
    int frames = 1;
    std::string out_ppm;

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--software") requested = RenderBackendKind::Software;
        else if (arg == "--vulkan") requested = RenderBackendKind::Vulkan;
        else if (arg == "--style" && i + 1 < argc) {
            std::string s = argv[++i];
            if (s == "psx") style = VisualStylePreset::PsxRetro;
            else if (s == "angola") style = VisualStylePreset::StylizedAngola;
            else style = VisualStylePreset::ModernPbr;
        } else if (arg == "--frames" && i + 1 < argc) {
            frames = std::max(1, std::stoi(argv[++i]));
        } else if (arg == "--out-ppm" && i + 1 < argc) {
            out_ppm = argv[++i];
        }
    }

    std::cout << "=== Cúanda Engine — Native PC Runner ===\n";
    std::cout << "  Vulkan compiled in: " << (is_vulkan_compiled_in() ? "YES" : "NO (SoftwareCPU fallback)") << "\n";

    auto backend = create_render_backend(requested);
    WindowConfig wcfg;
    wcfg.width = 640;
    wcfg.height = 360;
    wcfg.style = VisualStyleConfig::from_preset(style);

    std::string err;
    if (!backend->initialize(wcfg, err)) {
        std::cerr << "[RHI] Backend '" << backend->backend_name() << "' unavailable: " << err << "\n";
        if (requested != RenderBackendKind::Software) {
            std::cerr << "[RHI] Falling back to SoftwareCPU backend.\n";
            backend = create_render_backend(RenderBackendKind::Software);
            if (!backend->initialize(wcfg, err)) {
                std::cerr << "[RHI] Fatal fallback error: " << err << "\n";
                return 1;
            }
        } else {
            return 1;
        }
    }

    WorldScene scene = WorldScene::build_phase0_test_grounds(".");
    SmartObjectRegistry slots;
    for (const auto& e : scene.entities) {
        if (e.kind == EntityKind::Chair || e.kind == EntityKind::Bed) {
            slots.register_object(e.entity_id);
        }
    }
    EventBus bus;
    PhysicsWorld physics;
    PlayerState player{};
    player.position = {0.0f, 0.0f, 7.5f};

    NpcSystem npcs;
    npcs.init_test_grounds_npcs(scene, &slots);

    AtmosphereSettings atmo{};
    RenderCamera cam{};
    cam.position = {11.0f, 7.5f, 13.0f};
    cam.target = {0.0f, 1.0f, 0.0f};

    RenderFrameStats last_stats{};
    double sim_time = 0.0;
    constexpr float dt = 1.0f / 60.0f;

    for (int f = 0; f < frames; ++f) {
        sim_time += dt;
        PlayerInput empty_in{};
        physics.step(player, scene, empty_in, dt);
        npcs.step(scene, player.position, dt, &slots, &bus, sim_time);

        backend->begin_frame(cam, atmo);
        backend->render_scene(scene, &npcs.agents());
        last_stats = backend->end_frame();
    }

    std::cout << "  Backend:   " << last_stats.backend_name << "\n"
              << "  Style:     " << last_stats.style_name << "\n"
              << "  Entities:  " << last_stats.entities_visible << " visible / "
              << last_stats.entities_culled << " frustum-culled\n"
              << "  NPCs:      " << last_stats.npcs_rendered << "\n"
              << "  Triangles: " << last_stats.triangles_rendered << "\n"
              << "  FrameTime: " << last_stats.frame_time_ms << " ms\n";

    if (!out_ppm.empty()) {
        if (!backend->save_ppm(out_ppm, err)) {
            std::cerr << "[RHI] save_ppm failed: " << err << "\n";
            backend->shutdown();
            return 1;
        }
        std::cout << "  Saved PPM: " << out_ppm << "\n";
    }

    backend->shutdown();
    return 0;
}
