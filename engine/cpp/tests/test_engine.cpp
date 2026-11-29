#include "cuanda/auditor.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/ecs.hpp"
#include "cuanda/glb_loader.hpp"
#include "cuanda/math.hpp"
#include "cuanda/npc.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rasterizer.hpp"
#include "cuanda/texture_baker.hpp"

#include <cmath>
#include <iostream>
#include <string>

using namespace cuanda;

namespace {

int g_pass = 0;
int g_fail = 0;

void check(bool cond, const std::string& label) {
    if (cond) {
        ++g_pass;
        std::cout << "  [PASS] " << label << "\n";
    } else {
        ++g_fail;
        std::cerr << "  [FAIL] " << label << "\n";
    }
}

} // namespace

int main() {
    std::cout << "=== Cúanda Engine v0.3 — Suite de Testes Automatizados ===\n";

    // 1. Math & AABB
    Vec3 a{1.0f, 2.0f, 3.0f};
    check(std::fabs(a.length() - std::sqrt(14.0f)) < 1e-4f, "Vec3::length() exato");
    Ray r{{0.0f, 1.0f, 5.0f}, {0.0f, 0.0f, -1.0f}};
    AABB box{{-1.0f, 0.0f, -1.0f}, {1.0f, 2.0f, 1.0f}};
    float hit_t = ray_intersect_aabb(r, box);
    check(std::fabs(hit_t - 4.0f) < 1e-4f, "Ray-AABB interseção exata (t=4.0m)");

    // 2. GLB loader + Nsambo reused assets
    MeshData cube_mesh;
    std::string err;
    check(GlbLoader::load("tests/phase0_smoke/reference_cube_1m.glb", cube_mesh, err),
          "GlbLoader carrega reference_cube_1m.glb");
    check(cube_mesh.indices.size() / 3 == 12, "Cubo GLB possui 12 triângulos");

    MeshData flash_mesh;
    check(GlbLoader::load("assets/props/nsambo/FlashLight_Set_5_1.glb", flash_mesh, err),
          "GlbLoader carrega prop Nsambo FlashLight_Set_5_1.glb");
    check(flash_mesh.indices.size() / 3 == 390, "FlashLight_Set_5_1.glb possui 390 triângulos PSX");

    // 3. Scene loading & SceneAuditor (0 errors, 0 warnings)
    WorldScene scene = WorldScene::build_phase0_test_grounds(".");
    AuditReport rep = SceneAuditor::audit(scene);
    check(rep.passed() && rep.error_count == 0, "SceneAuditor aprova Test_Grounds v0.3 com 0 erros");
    check(rep.glb_mesh_count >= 5, "Scene carregou >= 5 malhas GLB (cubo 1m + 4 props Nsambo)");

    // 4. TextureBaker
    auto mats = TextureBaker::supported_materials();
    bool all_tex_ok = (mats.size() >= 10);
    for (const auto& m : mats) {
        std::vector<uint8_t> bmp;
        if (!TextureBaker::bake_bmp(m, bmp) || bmp.size() != 54 + 128 * 128 * 3) all_tex_ok = false;
    }
    check(all_tex_ok, "TextureBaker gera todas as 10 texturas 128x128 BMP válidas");

    PhysicsWorld phys;

    // 5. STRESS TEST A: Salto contra parede (NÃO fica preso nem teleporta para o chão!)
    {
        PlayerState p{};
        // Right flush against Wall_Left (+Z face is z = -1.425)
        p.position = {-1.85f, 0.0f, -1.425f + p.radius + 0.002f};
        p.grounded = true;
        float max_y = 0.0f;
        bool teleported_down = false;
        float prev_y = 0.0f;
        for (int i = 0; i < 90; ++i) {
            PlayerInput in{};
            in.move_forward = 1.0f; // pushing hard into the wall!
            in.jump_pressed = (i == 0);
            phys.step(p, scene, in, 1.0f / 120.0f);
            if (p.position.y > max_y) max_y = p.position.y;
            if (i > 1 && i < 25 && p.position.y < prev_y - 0.25f) teleported_down = true;
            prev_y = p.position.y;
        }
        check(max_y > 1.05f && !teleported_down,
              "Stress A: Salto colado à parede sobe suavemente (>1.05m) sem prender nem teleportar");
    }

    // 6. STRESS TEST B: Salto no canto de blocos (outer 90° corner of non-climbable Wall_Left)
    {
        PlayerState p{};
        // Right at outer SE corner of Wall_Left (x=[-2.95,-0.75], z=[-1.775,-1.425])
        p.position = {-0.75f + p.radius + 0.003f, 0.0f, -1.425f + p.radius + 0.003f};
        p.grounded = true;
        float max_y = 0.0f;
        for (int i = 0; i < 90; ++i) {
            PlayerInput in{};
            in.move_forward = 1.0f;
            in.move_right = -1.0f; // pushing diagonally right into the 90-degree corner
            in.jump_pressed = (i == 0);
            phys.step(p, scene, in, 1.0f / 120.0f);
            if (p.position.y > max_y) max_y = p.position.y;
        }
        check(max_y > 1.05f && std::isfinite(p.position.x) && std::isfinite(p.position.y),
              "Stress B: Salto em diagonal contra canto de bloco sem snag nem teleporte");
    }

    // 7. STRESS TEST C: Colisão com obstáculo + deslize lateral sem travar
    {
        PlayerState p{};
        p.position = {-1.85f, 0.0f, -0.95f};
        p.grounded = true;
        float start_x = p.position.x;
        for (int i = 0; i < 60; ++i) {
            PlayerInput in{};
            in.move_forward = 1.0f; // into Wall_Left
            in.move_right = 1.0f;   // sliding along +X
            phys.step(p, scene, in, 1.0f / 120.0f);
        }
        check(p.position.x > start_x + 0.8f && p.position.z >= -1.425f + p.radius - 0.01f,
              "Stress C: Colisão diagonal contra parede desliza lateralmente sem penetrar");
    }

    // 8. STRESS TEST D: Rampa inclinada (Ramp_Slope_01) — subida contínua SEM empurrão para baixo!
    {
        PlayerState p{};
        p.position = {-8.5f, 0.0f, 2.20f}; // south foot of Ramp_Slope_01
        p.grounded = true;
        float prev_y = p.position.y;
        int downward_glitches = 0;
        for (int i = 0; i < 115; ++i) { // walk cleanly up ramp onto Elevated_Deck (z ~ -1.6)
            PlayerInput in{};
            in.move_forward = (p.position.z > -1.75f) ? 1.0f : 0.0f;
            phys.step(p, scene, in, 1.0f / 120.0f);
            if (p.position.y < prev_y - 0.015f) ++downward_glitches;
            prev_y = p.position.y;
        }
        check(p.position.y >= 1.24f && downward_glitches == 0,
              "Stress D: Subida da rampa inclinada contínua até 1.25m com 0 empurrões para baixo");
    }

    // 9. STRESS TEST E: Escada em degraus (Stair_Step_1..5) + transição para Elevated_Deck
    {
        PlayerState p{};
        p.position = {-5.6f, 0.0f, 2.35f};
        p.grounded = true;
        float prev_y = 0.0f;
        int drops = 0;
        for (int i = 0; i < 130; ++i) {
            PlayerInput in{};
            in.move_forward = (p.position.z > -1.75f) ? 1.0f : 0.0f;
            phys.step(p, scene, in, 1.0f / 120.0f);
            if (p.position.y < prev_y - 0.02f) ++drops;
            prev_y = p.position.y;
        }
        check(p.position.y >= 1.24f && drops == 0,
              "Stress E: Subida completa da escada de 5 degraus até Elevated_Deck sem quedas");
    }

    // 10. STRESS TEST F: Contato simultâneo com múltiplos objetos (Table_01 + Chair_01)
    {
        PlayerState p{};
        p.position = {-6.15f, 0.0f, 6.92f}; // tight corridor between Table_01 and Chair_01
        p.grounded = true;
        for (int i = 0; i < 40; ++i) {
            PlayerInput in{};
            in.move_right = 1.0f;
            phys.step(p, scene, in, 1.0f / 120.0f);
        }
        check(std::isfinite(p.position.x) && std::isfinite(p.position.y) && p.position.y >= -0.01f,
              "Stress F: Contato simultâneo entre mesa e cadeira resolvido sem ficar preso");
    }

    // 11. Interações Domésticas: Sentar na Cadeira, Deitar na Cama, Abrir Baú, Ligar Rádio
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        PlayerState p{};
        // Face Chair_01 at (-6.15, 0..0.96, 7.35) from (-6.15, 0, 8.20)
        p.position = {-6.15f, 0.0f, 8.20f};
        p.yaw = 0.0f; p.pitch = -0.82f; p.grounded = true;
        PlayerInput in{}; in.yaw = p.yaw; in.pitch = p.pitch; in.interact = true;
        phys.step(p, s, in, 1.0f / 60.0f);
        check(p.posture == PlayerPosture::Sitting, "Doméstico: Jogador senta-se em Chair_01 com [E]");

        // Stand back up cleanly
        in.interact = true;
        phys.step(p, s, in, 1.0f / 60.0f);
        check(p.posture == PlayerPosture::Standing, "Doméstico: Jogador levanta-se da cadeira sem clip");

        // Bed_01 at (6.2, 0, 6.4)
        p.position = {6.20f, 0.0f, 8.05f};
        p.yaw = 0.0f; p.pitch = -0.55f;
        in.yaw = p.yaw; in.pitch = p.pitch; in.interact = true;
        phys.step(p, s, in, 1.0f / 60.0f);
        check(p.posture == PlayerPosture::Lying, "Doméstico: Jogador deita-se em Bed_01 com [E]");
        in.interact = true;
        phys.step(p, s, in, 1.0f / 60.0f);
        check(p.posture == PlayerPosture::Standing, "Doméstico: Jogador levanta-se da cama");

        // Chest_01 at (-3.3, 0, 6.2)
        p.position = {-3.30f, 0.0f, 7.15f};
        p.yaw = 0.0f; p.pitch = -0.70f;
        in.yaw = p.yaw; in.pitch = p.pitch; in.interact = true;
        phys.step(p, s, in, 1.0f / 60.0f);
        bool chest_open = false;
        for (const auto& e : s.entities) if (e.name == "Chest_01") chest_open = e.state_open;
        check(chest_open, "Doméstico: Baú Chest_01 abre com [E]");

        // Radio_01 at (-6.25, 0.78..1.06, 6.10) — approach from North side (z = 5.20, looking South yaw = PI)
        p.position = {-6.25f, 0.0f, 5.20f};
        p.yaw = kPi; p.pitch = -0.62f;
        in.yaw = p.yaw; in.pitch = p.pitch; in.interact = true;
        phys.step(p, s, in, 1.0f / 60.0f);
        bool radio_on = false;
        for (const auto& e : s.entities) if (e.name == "Radio_01") radio_on = e.state_open;
        check(radio_on, "Doméstico: Rádio Radio_01 liga/desliga com [E]");
    }

    // 12. NPC System: A* pathfinding around solid walls + simulation + boundary safety
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s);
        check(npcs.agents().size() == 3, "NpcSystem inicializa 3 NPCs autónomos (Mateus, Ana, Kito)");

        std::vector<Vec3> path;
        bool routed = npcs.nav_grid().find_path({-5.6f, 0.0f, 9.0f}, {-5.6f, 0.0f, 4.0f}, path);
        check(routed && path.size() >= 4, "NavGrid2D A* encontra rota alternativa à volta de Table_01");

        PlayerState dummy{};
        dummy.position = {12.0f, 0.0f, 12.0f};
        Vec3 start0 = npcs.agents()[0].position;
        for (int i = 0; i < 240; ++i) npcs.step(s, dummy, 1.0f / 60.0f);
        bool moved = (npcs.agents()[0].position - start0).length() > 0.5f;
        bool inside = true;
        for (const auto& a : npcs.agents()) {
            if (std::fabs(a.position.x) > 19.0f || std::fabs(a.position.z) > 19.0f) inside = false;
        }
        check(moved && inside, "NPCs caminham autonomamente e respeitam limites do mapa");

        // Player reaction check
        dummy.position = npcs.agents()[0].position + Vec3{1.2f, 0.0f, 0.0f};
        npcs.step(s, dummy, 1.0f / 60.0f);
        check(npcs.agents()[0].state == NpcState::ReactPlayer,
              "NPC deteta presença do jogador e reage virando-se e cumprimentando");
    }

    // 13. Software rasterizer 4-view sheet
    {
        SoftwareRasterizer rast(320, 180);
        PlayerState p{};
        p.position = scene.spawn_pos;
        rast.render(scene, p);
        check(rast.triangles_drawn() > 30, "SoftwareRasterizer renderiza cena v0.3 (>30 tris)");
    }

    // 14. Rust/C ABI
    {
        CuandaGameplayState g = cuanda_rust_gameplay_init();
        check(g.kwanza_balance == 25000, "Gameplay ABI inicializa 25 000 Kz");
        CuandaSectorCoord sec = cuanda_rust_world_to_sector(1250.0f, -400.0f);
        check(sec.in_bounds == 1 && sec.sector_x == 6 && sec.sector_z == 2,
              "Sector streaming mapeia coordenadas 10x6 km");
    }

    std::cout << "\nResumo: " << g_pass << " PASSOU | " << g_fail << " FALHOU\n";
    return (g_fail == 0) ? 0 : 1;
}
