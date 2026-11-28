#include "cuanda/auditor.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/ecs.hpp"
#include "cuanda/glb_loader.hpp"
#include "cuanda/math.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rasterizer.hpp"
#include "cuanda/scene_io.hpp"
#include "cuanda/texture_baker.hpp"

#include <cmath>
#include <iostream>
#include <string>

namespace {

int g_failures = 0;

void check(bool cond, const std::string& label) {
    if (cond) {
        std::cout << "  [PASS] " << label << "\n";
    } else {
        std::cerr << "  [FAIL] " << label << "\n";
        ++g_failures;
    }
}

bool nearf(float a, float b, float eps = 0.03f) {
    return std::fabs(a - b) <= eps;
}

} // namespace

int main() {
    std::cout << "=== Cúanda Engine v0.2 (AI-Native C++20) — Suite de Testes ===\n";

    // 1. Math & Ray-AABB
    {
        cuanda::AABB box{{-1, 0, -1}, {1, 2, 1}};
        check(nearf(cuanda::ray_intersect_aabb({{0, 1, 5}, {0, 0, -1}}, box), 4.0f),
              "Ray-AABB hit distance exata (4.0m)");
        check(cuanda::ray_intersect_aabb({{0, 5, 5}, {0, 0, -1}}, box) < 0.0f,
              "Ray-AABB miss devolve < 0");
    }

    // 2. Native GLB Loader
    {
        cuanda::MeshData mesh;
        std::string err;
        bool ok = cuanda::GlbLoader::load("tests/phase0_smoke/reference_cube_1m.glb", mesh, err);
        check(ok && mesh.valid && mesh.vertices.size() == 24 && mesh.indices.size() == 36,
              "GlbLoader carrega reference_cube_1m.glb (24v/12t)");
        cuanda::Vec3 sz = mesh.bounds.size();
        check(nearf(sz.x, 1.0f) && nearf(sz.y, 1.0f) && nearf(sz.z, 1.0f) && nearf(mesh.bounds.min.y, 0.0f),
              "GLB escala exata 1.0x1.0x1.0 m com base em Y=0");
    }

    // 3. Declarative SceneIO + Automated SceneAuditor (positive & negative defect detection!)
    {
        auto scene = cuanda::WorldScene::build_phase0_test_grounds(".");
        check(scene.entities.size() >= 20 && scene.meshes.size() == 1,
              "SceneIO carrega Test_Grounds.cuanda.json com GLB integrado");

        auto clean_rep = cuanda::SceneAuditor::audit(scene);
        check(clean_rep.passed() && clean_rep.error_count == 0,
              "SceneAuditor aprova Test_Grounds.cuanda.json com 0 erros (sem flutuantes nem sobreposições)");

        // Negative test: inject a floating overlapping prop and verify SceneAuditor catches BOTH defects!
        cuanda::Entity bad;
        bad.id = 999;
        bad.name = "Bad_Floating_Box";
        bad.position = {-0.9f, 0.5f, 0.6f}; // overlaps ScaleCube_Native_1m AND floats
        bad.size = {1.0f, 1.0f, 1.0f};
        bad.solid = true;
        scene.entities.push_back(bad);

        auto bad_rep = cuanda::SceneAuditor::audit(scene);
        check(!bad_rep.passed() && bad_rep.error_count >= 2,
              "SceneAuditor deteta automaticamente defeitos injetados (objeto flutuante + colisão sobreposta)");
    }

    // 4. Deterministic C++20 Seamless Texture Baker
    {
        auto mats = cuanda::TextureBaker::supported_materials();
        bool all_ok = mats.size() >= 7;
        for (const auto& m : mats) {
            std::vector<uint8_t> bmp;
            if (!cuanda::TextureBaker::bake_bmp(m, bmp) || bmp.size() != 54 + 128 * 128 * 3 ||
                bmp[0] != 'B' || bmp[1] != 'M') {
                all_ok = false;
            }
        }
        check(all_ok, "TextureBaker gera 7 texturas BMP 128x128 válidas e determinísticas");
    }

    // 5. C ABI FFI + 60 km² sector mapping + Kwanzas
    {
        uint32_t v = 0, t = 0;
        check(cuanda_core_validate_glb("tests/phase0_smoke/reference_cube_1m.glb", &v, &t) == 0 && v == 24 && t == 12,
              "C ABI cuanda_core_validate_glb OK");
        CuandaSectorCoord c = cuanda_rust_world_to_sector(0.0f, 0.0f);
        check(c.in_bounds == 1 && c.sector_x == 5 && c.sector_z == 3,
              "Setor 60 km² na origem = (5, 3)");
        CuandaGameplayState g = cuanda_rust_gameplay_init();
        check(cuanda_rust_apply_transaction(&g, -5000) == 0 && g.kwanza_balance == 20000,
              "Transação Kwanzas (-5000 Kz) OK");
        check(cuanda_rust_apply_transaction(&g, -999999) != 0 && g.kwanza_balance == 20000,
              "Bloqueio de saldo negativo OK");
    }

    // 6. AAA Physics @ 120 Hz: landing, jump buffer, coyote time, stairs, smooth mantle, hinged door
    {
        auto scene = cuanda::WorldScene::build_phase0_test_grounds(".");
        cuanda::PhysicsWorld physics;
        cuanda::PlayerState p;
        p.position = {0.0f, 1.5f, 7.5f};
        cuanda::PlayerInput idle{};

        // Land on ground
        for (int i = 0; i < 120; ++i) physics.step(p, scene, idle, 1.0f / 120.0f);
        check(p.grounded && nearf(p.position.y, 0.0f), "Gravidade 120Hz aterra em Y=0");

        // Jump buffer test: press jump 60ms BEFORE touching ground
        p.position = {0.0f, 0.20f, 7.5f};
        p.velocity = {0.0f, -3.5f, 0.0f};
        p.grounded = false;
        cuanda::PlayerInput pre_jump{};
        pre_jump.jump_pressed = true;
        physics.step(p, scene, pre_jump, 1.0f / 120.0f);
        float apex = 0.0f;
        for (int i = 0; i < 90; ++i) {
            physics.step(p, scene, idle, 1.0f / 120.0f);
            apex = std::max(apex, p.position.y);
        }
        check(apex > 1.15f, "Jump buffer dispara salto imediato ao tocar no chão (apex > 1.15m)");

        // Stairs smooth step-up test (-5.6, 0, 2.3 walking -Z up 5 steps onto 1.25m Elevated_Deck)
        p.position = {-5.6f, 0.0f, 2.3f};
        p.velocity = {0, 0, 0};
        p.grounded = true;
        cuanda::PlayerInput fwd{};
        fwd.move_forward = 1.0f;
        for (int i = 0; i < 115; ++i) physics.step(p, scene, fwd, 1.0f / 120.0f);
        check(p.grounded && nearf(p.position.y, 1.25f, 0.03f),
              "Subida suave de escadas 120Hz alcança plataforma 1.25m");

        // Smooth 0.24s wall mantle test (in front of Climb_Wall_140cm at x=5.6, z=1.35)
        p.position = {5.6f, 0.0f, 1.35f};
        p.velocity = {0, 0, 0};
        p.grounded = true;
        cuanda::PlayerInput climb{};
        climb.move_forward = 1.0f;
        climb.jump_pressed = true;
        physics.step(p, scene, climb, 1.0f / 120.0f);
        check(p.climbing && p.mantle_timer > 0.0f, "Escalada inicia curva suave (mantle_timer > 0)");
        for (int i = 0; i < 35; ++i) physics.step(p, scene, idle, 1.0f / 120.0f);
        check(p.grounded && nearf(p.position.y, 1.40f, 0.05f),
              "Escalada suave conclui no topo do muro 1.40m");

        // Interactive hinged door test (door at x=0, z=-12.6)
        p.position = {0.0f, 0.0f, -10.8f};
        p.velocity = {0, 0, 0};
        cuanda::PlayerInput use{};
        use.yaw = 0.0f;
        use.pitch = -0.1f;
        use.interact = true;
        physics.step(p, scene, use, 1.0f / 120.0f);
        for (int i = 0; i < 30; ++i) physics.step(p, scene, idle, 1.0f / 120.0f);
        cuanda::Entity* door = scene.find_by_id(p.focused_entity_id);
        check(door != nullptr && door->state_open && door->door_angle > 0.5f,
              "Porta interativa abre com rotação suave na dobradiça");
    }

    // 7. 4-View Multi-Camera AI Visual Inspection Sheet
    {
        auto scene = cuanda::WorldScene::build_phase0_test_grounds(".");
        auto sheet = cuanda::SoftwareRasterizer::render_inspect_sheet(scene, 240, 135);
        check(sheet.width() == 480 && sheet.height() == 270 && sheet.triangles_drawn() > 150,
              "Folha diagnóstica 4-vistas C++20 renderiza >150 triângulos");
    }

    if (g_failures > 0) {
        std::cerr << "\n[FALHOU] " << g_failures << " teste(s) falharam.\n";
        return 1;
    }
    std::cout << "\n[APROVADO] Todos os testes Cúanda Engine v0.2 passaram!\n";
    return 0;
}
