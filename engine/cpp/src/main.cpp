#include "cuanda/auditor.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/ecs.hpp"
#include "cuanda/glb_loader.hpp"
#include "cuanda/npc.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rasterizer.hpp"
#include "cuanda/rhi.hpp"
#include "cuanda/server.hpp"

#include <chrono>
#include <fstream>
#include <iostream>
#include <string>

int main(int argc, char** argv) {
    std::string mode = "--self-test";
    std::string host = "127.0.0.1"; // BUG-008: safe localhost default
    uint16_t port = 8080;
    std::string repo_root = ".";
    std::string cors_origin = "";
    bool dev_tools = false;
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
        } else if (arg == "--cors-origin" && i + 1 < argc) {
            cors_origin = argv[++i];
        } else if (arg == "--dev-tools") {
            dev_tools = true;
        } else if (arg == "--out" && i + 1 < argc) {
            render_out = argv[++i];
        }
    }

    if (mode == "--serve") {
        cuanda::EngineRuntimeConfig cfg{host, port, repo_root, cors_origin, dev_tools};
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
        cuanda::NpcSystem npcs;
        npcs.init_test_grounds_npcs(scene);

        // Render 4 camera views via the RHI IRenderBackend (SoftwareCPU) with frustum culling + articulated NPCs!
        const int pw = 480, ph = 270;
        auto backend = cuanda::create_render_backend(cuanda::RenderBackendKind::Software);
        cuanda::WindowConfig wcfg;
        wcfg.width = pw;
        wcfg.height = ph;
        wcfg.style = cuanda::VisualStyleConfig::from_preset(cuanda::VisualStylePreset::ModernPbr);
        std::string rerr;
        if (!backend->initialize(wcfg, rerr)) {
            std::cerr << "[CUANDA][ERR] RHI init failed: " << rerr << "\n";
            return 1;
        }

        cuanda::AtmosphereSettings atmo{};
        struct ViewSpec { cuanda::Vec3 eye; cuanda::Vec3 tgt; float fov; int dx; int dy; };
        const ViewSpec views[4] = {
            {{12.5f, 8.0f, 13.5f},  {0.0f, 1.0f, 0.0f},  60.0f, 0,  0},  // Hero 3/4
            {{0.01f, 24.0f, 0.01f}, {0.0f, 0.0f, 0.0f},  68.0f, pw, 0},  // Top-Down Map
            {{-16.0f, 3.8f, 6.0f},  {0.0f, 1.2f, -1.5f}, 58.0f, 0,  ph}, // Side Elevation
            {{0.0f, 1.65f, 7.5f},   {0.0f, 1.2f, -2.5f}, 68.0f, pw, ph}  // Player Eye-Level
        };

        const int sw = pw * 2, sh = ph * 2;
        std::vector<uint8_t> sheet_rgb(static_cast<size_t>(sw * sh * 3), 24);
        uint32_t total_tris = 0;
        uint32_t total_culled = 0;

        for (const auto& v : views) {
            cuanda::RenderCamera cam{};
            cam.position = v.eye;
            cam.target = v.tgt;
            cam.fov_y_deg = v.fov;
            backend->begin_frame(cam, atmo);
            backend->render_scene(scene, &npcs.agents());
            auto st = backend->end_frame();
            total_tris += st.triangles_rendered;
            total_culled += st.entities_culled;

            std::vector<uint8_t> prgb;
            int rw = 0, rh = 0;
            if (backend->readback_rgb8(prgb, rw, rh)) {
                for (int y = 0; y < rh; ++y) {
                    for (int x = 0; x < rw; ++x) {
                        const size_t si = static_cast<size_t>((y * rw + x) * 3);
                        const size_t di = static_cast<size_t>(((v.dy + y) * sw + (v.dx + x)) * 3);
                        sheet_rgb[di + 0] = prgb[si + 0];
                        sheet_rgb[di + 1] = prgb[si + 1];
                        sheet_rgb[di + 2] = prgb[si + 2];
                    }
                }
            }
        }
        backend->shutdown();

        std::ofstream ofs(render_out, std::ios::binary);
        if (!ofs) {
            std::cerr << "[CUANDA][ERR] Falha ao guardar folha de inspeção: " << render_out << "\n";
            return 1;
        }
        ofs << "P6\n" << sw << " " << sh << "\n255\n";
        ofs.write(reinterpret_cast<const char*>(sheet_rgb.data()), static_cast<std::streamsize>(sheet_rgb.size()));
        ofs.close();

        auto t1 = std::chrono::steady_clock::now();
        double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
        std::cout << "[CUANDA][INSPECT] Folha 4-vistas 960x540 (RHI SoftwareCPU + 3 NPCs) renderizada em " << ms
                  << " ms | triângulos: " << total_tris
                  << " | frustum-culled: " << total_culled
                  << " | ficheiro: " << render_out << "\n";
        return (total_tris > 100) ? 0 : 1;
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
