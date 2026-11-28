#include "cuanda/cuanda_ffi.h"
#include "cuanda/ecs.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rasterizer.hpp"
#include "cuanda/server.hpp"

#include <chrono>
#include <iostream>
#include <string>

int main(int argc, char** argv) {
    std::string mode = "--self-test";
    std::string host = "0.0.0.0";
    uint16_t port = 8080;
    std::string repo_root = ".";
    std::string render_out = "tests/engine/render_test_output.ppm";

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--serve" || arg == "--self-test" || arg == "--render-test") {
            mode = arg;
        } else if (arg == "--host" && i + 1 < argc) {
            host = argv[++i];
        } else if (arg == "--port" && i + 1 < argc) {
            port = static_cast<uint16_t>(std::stoi(argv[++i]));
        } else if (arg == "--root" && i + 1 < argc) {
            repo_root = argv[++i];
        } else if (arg == "--out" && i + 1 < argc) {
            render_out = argv[++i];
        }
    }

    if (mode == "--serve") {
        cuanda::EngineRuntimeConfig cfg{host, port, repo_root};
        cuanda::EngineServer server(cfg);
        return server.run();
    }

    auto scene = cuanda::WorldScene::build_phase0_test_grounds(repo_root);
    cuanda::PhysicsWorld physics;
    cuanda::PlayerState player;

    if (mode == "--render-test") {
        player.position = {1.2f, 0.8f, 6.8f};
        player.yaw = -0.10f;
        player.pitch = -0.14f;

        auto t0 = std::chrono::steady_clock::now();
        cuanda::SoftwareRasterizer rast(640, 360);
        rast.render(scene, player);
        auto t1 = std::chrono::steady_clock::now();
        double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();

        if (!rast.save_ppm(render_out)) {
            std::cerr << "[CUANDA][ERR] Falha ao guardar render: " << render_out << "\n";
            return 1;
        }
        std::cout << "[CUANDA][RENDER] Frame 640x360 renderizado em " << ms
                  << " ms | triângulos desenhados: " << rast.triangles_drawn()
                  << " | ficheiro: " << render_out << "\n";
        return (rast.triangles_drawn() > 10) ? 0 : 1;
    }

    // --self-test: quick smoke benchmark of physics + GLB + FFI
    cuanda::PlayerInput in{};
    in.move_forward = 1.0f;
    auto t0 = std::chrono::steady_clock::now();
    for (int i = 0; i < 600; ++i) {
        physics.step(player, scene, in, 1.0f / 60.0f);
    }
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();

    std::cout << "[CUANDA][SMOKE] C++20 Core ABI v" << cuanda_core_abi_version()
              << " | Entidades: " << scene.entities.size()
              << " | Malhas GLB: " << scene.meshes.size()
              << " | 600 ticks (10s sim) em " << ms << " ms ("
              << (ms * 1000.0 / 600.0) << " us/tick)\n";
    return 0;
}
