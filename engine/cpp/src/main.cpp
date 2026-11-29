#include "cuanda/auditor.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/ecs.hpp"
#include "cuanda/glb_loader.hpp"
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
    std::string render_out = "tests/engine/inspect_sheet.ppm";
    std::string glb_arg;

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--serve" || arg == "--self-test" || arg == "--render-test" ||
            arg == "--inspect-sheet" || arg == "--audit") {
            mode = arg;
        } else if (arg == "--inspect-glb" && i + 1 < argc) {
            mode = arg;
            glb_arg = argv[++i];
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

    if (mode == "--inspect-glb") {
        cuanda::MeshData mesh;
        std::string err;
        if (!cuanda::GlbLoader::load(glb_arg, mesh, err)) {
            std::cerr << "[CUANDA][GLB][FAIL] " << err << "\n";
            return 1;
        }
        cuanda::Vec3 sz = mesh.bounds.size();
        std::cout << "[CUANDA][GLB][OK] " << glb_arg
                  << " | verts=" << mesh.vertices.size()
                  << " | tris=" << (mesh.indices.size() / 3)
                  << " | size=(" << sz.x << ", " << sz.y << ", " << sz.z << ") m"
                  << " | minY=" << mesh.bounds.min.y << " m\n";
        return 0;
    }

    auto scene = cuanda::WorldScene::build_phase0_test_grounds(repo_root);

    if (mode == "--audit") {
        cuanda::AuditReport rep = cuanda::SceneAuditor::audit(scene);
        std::cout << rep.to_json() << "\n";
        return rep.passed() ? 0 : 1;
    }

    if (mode == "--inspect-sheet" || mode == "--render-test") {
        auto t0 = std::chrono::steady_clock::now();
        cuanda::SoftwareRasterizer sheet = cuanda::SoftwareRasterizer::render_inspect_sheet(scene, 480, 270);
        auto t1 = std::chrono::steady_clock::now();
        double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
        if (!sheet.save_ppm(render_out)) {
            std::cerr << "[CUANDA][ERR] Falha ao guardar folha de inspeção: " << render_out << "\n";
            return 1;
        }
        std::cout << "[CUANDA][INSPECT] Folha 4-vistas 960x540 renderizada em " << ms
                  << " ms | triângulos totais: " << sheet.triangles_drawn()
                  << " | ficheiro: " << render_out << "\n";
        return (sheet.triangles_drawn() > 100) ? 0 : 1;
    }

    // --self-test
    cuanda::PhysicsWorld physics;
    cuanda::PlayerState player;
    player.position = scene.spawn_pos;
    cuanda::PlayerInput in{};
    in.move_forward = 1.0f;
    auto t0 = std::chrono::steady_clock::now();
    for (int i = 0; i < 600; ++i) {
        physics.step(player, scene, in, 1.0f / 120.0f);
    }
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    cuanda::AuditReport rep = cuanda::SceneAuditor::audit(scene);

        std::cout << "[CUANDA][SMOKE] Engine v0.3 ABI v" << cuanda_core_abi_version()
              << " | Entidades: " << rep.entity_count
              << " | Auditoria: " << (rep.passed() ? "PASS" : "FAIL")
              << " (" << rep.error_count << " err, " << rep.warning_count << " warn)"
              << " | 600 ticks @ 120Hz em " << ms << " ms ("
              << (ms * 1000.0 / 600.0) << " us/tick)\n";
    return rep.passed() ? 0 : 1;
}
