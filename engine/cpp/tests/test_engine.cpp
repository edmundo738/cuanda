#include "cuanda/cuanda_ffi.h"
#include "cuanda/ecs.hpp"
#include "cuanda/glb_loader.hpp"
#include "cuanda/math.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rasterizer.hpp"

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

bool nearf(float a, float b, float eps = 0.02f) {
    return std::fabs(a - b) <= eps;
}

} // namespace

int main() {
    std::cout << "=== Cúanda Engine C++20 — Suite de Testes Automatizados ===\n";

    // 1. Math & Ray-AABB
    {
        cuanda::AABB box{{-1, 0, -1}, {1, 2, 1}};
        cuanda::Ray hit_ray{{0, 1, 5}, {0, 0, -1}};
        cuanda::Ray miss_ray{{0, 5, 5}, {0, 0, -1}};
        float t_hit = cuanda::ray_intersect_aabb(hit_ray, box);
        float t_miss = cuanda::ray_intersect_aabb(miss_ray, box);
        check(nearf(t_hit, 4.0f), "Ray-AABB hit distance exata (4.0m)");
        check(t_miss < 0.0f, "Ray-AABB miss devolve < 0");
    }

    // 2. Native C++ GLB Loader on real reference_cube_1m.glb
    {
        cuanda::MeshData mesh;
        std::string err;
        bool ok = cuanda::GlbLoader::load("tests/phase0_smoke/reference_cube_1m.glb", mesh, err);
        check(ok && mesh.valid, "GlbLoader carrega tests/phase0_smoke/reference_cube_1m.glb");
        check(mesh.vertices.size() == 24, "GLB tem 24 vértices (cubo com UVs por face)");
        check(mesh.indices.size() == 36, "GLB tem 36 índices (12 triângulos)");
        cuanda::Vec3 sz = mesh.bounds.size();
        check(nearf(sz.x, 1.0f) && nearf(sz.y, 1.0f) && nearf(sz.z, 1.0f),
              "GLB respeita escala real 1.0 x 1.0 x 1.0 m");
        check(nearf(mesh.bounds.min.y, 0.0f), "GLB assenta corretamente em Y=0.0 m");
    }

    // 3. C ABI FFI validation & sector mapping (60 km² grid)
    {
        uint32_t v = 0, t = 0;
        int32_t rc = cuanda_core_validate_glb("tests/phase0_smoke/reference_cube_1m.glb", &v, &t);
        check(rc == 0 && v == 24 && t == 12, "C ABI cuanda_core_validate_glb devolve 24v/12t");

        CuandaSectorCoord s_center = cuanda_rust_world_to_sector(0.0f, 0.0f);
        CuandaSectorCoord s_out = cuanda_rust_world_to_sector(6500.0f, 0.0f);
        check(s_center.in_bounds == 1 && s_center.sector_x == 5 && s_center.sector_z == 3,
              "Mapeamento de setor 60 km² na origem -> setor (5, 3)");
        check(s_out.in_bounds == 0, "Coordenada fora dos 60 km² devolve in_bounds=0");

        CuandaGameplayState g = cuanda_rust_gameplay_init();
        check(g.kwanza_balance == 25000, "Saldo inicial de Kwanzas = 25000 Kz");
        check(cuanda_rust_apply_transaction(&g, -5000) == 0 && g.kwanza_balance == 20000,
              "Transação válida (-5000 Kz) atualiza saldo");
        check(cuanda_rust_apply_transaction(&g, -999999) != 0 && g.kwanza_balance == 20000,
              "Transação acima do saldo é rejeitada sem corromper estado");
    }

    // 4. Physics: gravity, ground landing, jump, stairs step-up, wall mantle, door interaction
    {
        auto scene = cuanda::WorldScene::build_phase0_test_grounds(".");
        cuanda::PhysicsWorld physics;
        cuanda::PlayerState p;
        p.position = {0.0f, 2.0f, 6.0f};
        cuanda::PlayerInput idle{};

        for (int i = 0; i < 90; ++i) physics.step(p, scene, idle, 1.0f / 60.0f);
        check(p.grounded && nearf(p.position.y, 0.0f, 0.03f), "Gravidade aterra jogador no piso Y=0");

        // Jump test
        cuanda::PlayerInput jump_in{};
        jump_in.jump_pressed = true;
        physics.step(p, scene, jump_in, 1.0f / 60.0f);
        float max_y = p.position.y;
        for (int i = 0; i < 40; ++i) {
            physics.step(p, scene, idle, 1.0f / 60.0f);
            max_y = std::max(max_y, p.position.y);
        }
        check(max_y > 1.0f, "Salto atinge altura esperada (> 1.0m)");

        // Stairs auto step-up test (-4.5, 0, -0.5 walking -Z up 5 steps to 1.25m deck)
        p.position = {-4.5f, 0.0f, -0.4f};
        p.velocity = {0, 0, 0};
        p.grounded = true;
        cuanda::PlayerInput walk_fwd{};
        walk_fwd.move_forward = 1.0f;
        for (int i = 0; i < 110; ++i) physics.step(p, scene, walk_fwd, 1.0f / 60.0f);
        check(p.position.y >= 1.20f, "Subida automática de escadas alcança plataforma 1.25m");

        // Climbable 1.40m wall mantle test (in front of Climb_Wall_140cm at x=5.2, z=-1.1)
        p.position = {5.2f, 0.0f, -1.15f};
        p.velocity = {0, 0, 0};
        p.grounded = true;
        cuanda::PlayerInput climb_in{};
        climb_in.move_forward = 1.0f;
        climb_in.jump_pressed = true;
        physics.step(p, scene, climb_in, 1.0f / 60.0f);
        check(p.climbing && nearf(p.position.y, 1.40f, 0.05f),
              "Escalada/mantle sobe muro escalável de 1.40m");

        // Interactive door raycast + toggle test (door at 0.775, 0, -9.8)
        p.position = {0.775f, 0.0f, -8.2f};
        p.velocity = {0, 0, 0};
        cuanda::PlayerInput use_door{};
        use_door.yaw = 0.0f;
        use_door.pitch = -0.1f;
        use_door.interact = true;
        physics.step(p, scene, use_door, 1.0f / 60.0f);
        cuanda::Entity* door = scene.find_by_id(p.focused_entity_id);
        check(door != nullptr && door->kind == cuanda::EntityKind::Door && door->state_open,
              "Raycast + interação [E] abre porta dinâmica");
    }

    // 5. Headless C++ Software 3D Rasterizer self-test
    {
        auto scene = cuanda::WorldScene::build_phase0_test_grounds(".");
        cuanda::PlayerState cam;
        cam.position = {1.2f, 0.8f, 6.8f};
        cam.yaw = -0.10f;
        cam.pitch = -0.14f;
        cuanda::SoftwareRasterizer rast(320, 180);
        rast.render(scene, cam);
        check(rast.triangles_drawn() > 25, "Rasterizador 3D software desenha cena (>25 triângulos)");
    }

    if (g_failures > 0) {
        std::cerr << "\n[FALHOU] " << g_failures << " teste(s) falharam.\n";
        return 1;
    }
    std::cout << "\n[APROVADO] Todos os testes unitários e de integração C++20 passaram!\n";
    return 0;
}
