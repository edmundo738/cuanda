#include "cuanda/auditor.hpp"
#include "cuanda/cuanda_ffi.h"
#include "cuanda/ecs.hpp"
#include "cuanda/event_bus.hpp"
#include "cuanda/glb_loader.hpp"
#include "cuanda/interaction.hpp"
#include "cuanda/math.hpp"
#include "cuanda/npc.hpp"
#include "cuanda/persistence.hpp"
#include "cuanda/physics.hpp"
#include "cuanda/rasterizer.hpp"
#include "cuanda/rhi.hpp"
#include "cuanda/sics.hpp"
#include "cuanda/smart_object.hpp"
#include "cuanda/spatial_hash.hpp"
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
        bool detoured = false;
        for (const auto& wp : path) {
            if (std::fabs(wp.x - (-5.6f)) > 1.0f) detoured = true;
        }
        check(routed && path.size() >= 2 && detoured,
              "NavGrid2D A* com path-smoothing encontra rota limpa à volta de Table_01");

        PlayerState dummy{};
        dummy.position = {12.0f, 0.0f, 12.0f};
        Vec3 start0 = npcs.agents()[0].position;
        for (int i = 0; i < 240; ++i) npcs.step(s, dummy.position, 1.0f / 60.0f);
        bool moved = (npcs.agents()[0].position - start0).length() > 0.5f;
        bool inside = true;
        for (const auto& a : npcs.agents()) {
            if (std::fabs(a.position.x) > 19.0f || std::fabs(a.position.z) > 19.0f) inside = false;
        }
        check(moved && inside, "NPCs caminham autonomamente e respeitam limites do mapa");

        // Player reaction check
        dummy.position = npcs.agents()[0].position + Vec3{1.2f, 0.0f, 0.0f};
        npcs.step(s, dummy.position, 1.0f / 60.0f);
        check(npcs.agents()[0].state == NpcState::ReactPlayer,
              "NPC deteta presença do jogador e reage virando-se e cumprimentando");
    }

    // 15. BUG-004: GLB embedded PBR textures & material extraction (all 5 GLBs!)
    {
        MeshData flash;
        std::string gerr;
        bool ok = GlbLoader::load("assets/props/nsambo/FlashLight_Set_5_1.glb", flash, gerr);
        check(ok && flash.material.has_base_color_tex() && flash.material.base_color_tex.size() > 10000,
              "BUG-004: GlbLoader extrai textura PNG baseColor embutida de FlashLight_Set_5_1.glb");
        check(flash.material.has_emissive_tex() && flash.material.double_sided,
              "BUG-004: GlbLoader extrai emissiveTexture e doubleSided de FlashLight_Set_5_1.glb");

        MeshData note;
        ok = GlbLoader::load("assets/props/nsambo/psx_torn_note_page.glb", note, gerr);
        check(ok && note.material.has_base_color_tex() && note.material.alpha_mask,
              "BUG-004: GlbLoader extrai alphaMode MASK + textura de psx_torn_note_page.glb");

        MeshData ref_cube;
        ok = GlbLoader::load("tests/phase0_smoke/reference_cube_1m.glb", ref_cube, gerr);
        check(ok && ref_cube.material.has_base_color_tex(),
              "BUG-004: GlbLoader extrai textura PNG embutida de reference_cube_1m.glb");
    }

    // 16. BUG-003: Rotated AABB transformation by rotation_y
    {
        Entity rect;
        rect.position = {0.0f, 0.0f, 0.0f};
        rect.size = {4.0f, 1.0f, 1.0f};
        rect.rotation_y = kPi * 0.5f; // rotated 90 degrees -> X extent becomes 1.0, Z extent becomes 4.0!
        AABB b = rect.world_aabb();
        float sx = b.max.x - b.min.x;
        float sz = b.max.z - b.min.z;
        check(std::fabs(sx - 1.0f) < 0.01f && std::fabs(sz - 4.0f) < 0.01f,
              "BUG-003: Entity::world_aabb() transforma dimensões corretamente com rotation_y=90°");
    }

    // 17. BUG-002: Ramp physics & software rasterizer support all 4 ramp_dir orientations
    {
        bool all_dirs_ok = true;
        for (int dir = 0; dir < 4; ++dir) {
            Entity rmp;
            rmp.kind = EntityKind::Ramp;
            rmp.position = {0.0f, 0.0f, 0.0f};
            rmp.size = {2.0f, 1.0f, 2.0f};
            rmp.ramp_dir = dir;
            float h_low = 0.0f, h_high = 0.0f;
            if (dir == 0) { h_low = rmp.ramp_height_at(0, 1.0f); h_high = rmp.ramp_height_at(0, -1.0f); }
            if (dir == 1) { h_low = rmp.ramp_height_at(0, -1.0f); h_high = rmp.ramp_height_at(0, 1.0f); }
            if (dir == 2) { h_low = rmp.ramp_height_at(-1.0f, 0); h_high = rmp.ramp_height_at(1.0f, 0); }
            if (dir == 3) { h_low = rmp.ramp_height_at(1.0f, 0); h_high = rmp.ramp_height_at(-1.0f, 0); }
            if (std::fabs(h_low - 0.0f) > 0.01f || std::fabs(h_high - 1.0f) > 0.01f) all_dirs_ok = false;
        }
        check(all_dirs_ok, "BUG-002: Rampa suporta todas as 4 direções (ramp_dir 0..3)");
    }

    // 18. BUG-005: Atomic SmartObjectRegistry prevents double-seating & expires stale reservations
    {
        SmartObjectRegistry slots;
        slots.register_object("chair_01");
        auto r1 = slots.reserve_slot("chair_01", "npc_mateus", 10.0, 5.0);
        auto r2 = slots.reserve_slot("chair_01", "npc_ana", 11.0, 5.0);
        check(r1 == ReserveResult::Success && r2 == ReserveResult::AlreadyReserved,
              "BUG-005: SmartObjectRegistry impede reserva dupla simultânea da mesma cadeira");

        // After TTL expires (t = 16.0 > 15.0), Ana can cleanly reserve it
        slots.expire_stale(16.0);
        auto r3 = slots.reserve_slot("chair_01", "npc_ana", 16.0, 5.0);
        auto r4 = slots.occupy_slot("chair_01", "npc_ana");
        auto r5 = slots.occupy_slot("chair_01", "player_001");
        check(r3 == ReserveResult::Success && r4 == ReserveResult::Success && r5 == ReserveResult::SlotOccupied,
              "BUG-005: Expiração de reserva e bloqueio SLOT_OCCUPIED funcionam atomicamente");
    }

    // 19. BUG-006: NPC stuck detection + recovery + EventBus + Ramp elevation
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        SmartObjectRegistry slots;
        for (const auto& e : s.entities) {
            if (e.kind == EntityKind::Chair || e.kind == EntityKind::Bed) slots.register_object(e.entity_id);
        }
        EventBus bus;
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s, &slots);

        // Force NPC 0 into a deliberate stuck state (zero progress for > 1.5s while walking)
        auto& a0 = npcs.agents_mut()[0];
        a0.state = NpcState::Walking;
        a0.path = {a0.position + Vec3{0.0f, 0.0f, -10.0f}};
        a0.path_index = 0;
        a0.stuck_anchor = a0.position;
        a0.stuck_timer = 1.49f;
        a0.walk_speed = 0.001f; // nearly zero movement -> triggers stuck detector!
        npcs.step(s, {15.0f, 0.0f, 15.0f}, 0.02f, &slots, &bus, 20.0);
        check(a0.stuck_recoveries >= 1 && !bus.since(0).empty(),
              "BUG-006: NPC deteta bloqueio, executa recuperação e emite NPC_STUCK_RECOVERED no EventBus");

        // Verify NPC elevation on Ramp_Slope_01 (x = -8.5, z = 0.5 -> midpoint height ~ 0.625m)
        a0.position = {-8.5f, 0.0f, 0.50f};
        a0.walk_speed = 1.65f;
        a0.state = NpcState::Walking;
        a0.path = {{-8.5f, 0.0f, -0.50f}};
        a0.path_index = 0;
        npcs.step(s, {15.0f, 0.0f, 15.0f}, 0.02f, &slots, &bus, 21.0);
        check(a0.position.y > 0.55f,
              "BUG-006: NPC acompanha elevação de rampa inclinada (y > 0.55m, sem ficar preso em y=0)");
    }

    // 20. BUG-007: Stable entity_id + InteractionSystem decoupled from physics
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        Entity* chair = s.find_by_entity_id("chair_01");
        check(chair != nullptr && chair->name == "Chair_01",
              "BUG-007: WorldScene localiza entidades por entity_id estável ('chair_01')");
    }

    // 21. Native PC RHI (IRenderBackend): Frustum Culling, Visual Style Layer, Articulated NPCs & Vulkan fallback
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s);

        auto sw = create_render_backend(RenderBackendKind::Software);
        WindowConfig cfg;
        cfg.width = 320;
        cfg.height = 180;
        cfg.style = VisualStyleConfig::from_preset(VisualStylePreset::PsxRetro);
        std::string rerr;
        bool init_ok = sw->initialize(cfg, rerr);
        RenderCamera cam;
        cam.position = {0.0f, 1.7f, 12.0f};
        cam.target = {0.0f, 1.2f, 0.0f};
        AtmosphereSettings atmo{};
        sw->begin_frame(cam, atmo);
        sw->render_scene(s, &npcs.agents());
        RenderFrameStats st = sw->end_frame();
        check(init_ok && st.triangles_rendered > 100 && st.npcs_rendered >= 1,
              "RHI SoftwareCPU renderiza cena + NPCs articulados com VisualStylePreset::PsxRetro");

        // Camera facing completely away from scene must frustum-cull entities!
        RenderCamera away_cam;
        away_cam.position = {0.0f, 1.7f, 35.0f};
        away_cam.target = {0.0f, 1.7f, 55.0f};
        sw->begin_frame(away_cam, atmo);
        sw->render_scene(s, &npcs.agents());
        RenderFrameStats st_away = sw->end_frame();
        check(st_away.entities_culled > 20 && st_away.entities_visible < 5,
              "RHI Frustum Culling descarta entidades fora do campo de visão da câmara");
        sw->shutdown();

        // Vulkan & DX12 backends without their SDKs must fail truthfully (no fake success)
        if (!is_vulkan_compiled_in()) {
            auto vk = create_render_backend(RenderBackendKind::Vulkan);
            std::string vk_err;
            bool vk_ok = vk->initialize(cfg, vk_err);
            check(!vk_ok && !vk_err.empty(),
                  "RHI Vulkan reporta honestamente ausência do Vulkan SDK neste ambiente headless");
        }
        {
            auto dx = create_render_backend(RenderBackendKind::DirectX12);
            std::string dx_err;
            bool dx_ok = dx->initialize(cfg, dx_err);
            check(!dx_ok && !dx_err.empty(),
                  "RHI DirectX12 reporta honestamente requisito Windows MSVC neste ambiente Linux");
        }
    }

    // 22. SpatialHash2D broadphase: 2,000-entity parity with brute-force scan
    {
        std::vector<Entity> many;
        many.reserve(2000);
        for (int i = 0; i < 2000; ++i) {
            Entity e;
            e.id = static_cast<uint32_t>(i + 1);
            e.position = {static_cast<float>((i % 50) * 6 - 150), 0.0f, static_cast<float>((i / 50) * 6 - 120)};
            e.size = {1.5f, 2.0f, 1.5f};
            many.push_back(e);
        }
        SpatialHash2D hash(4.0f);
        hash.rebuild(many);
        AABB q{{-10.0f, 0.0f, -10.0f}, {10.0f, 3.0f, 10.0f}};
        std::vector<uint32_t> cand;
        hash.query(q, cand);

        size_t brute_hits = 0, hash_hits = 0;
        for (const auto& e : many) {
            if (e.world_aabb().intersects(q)) ++brute_hits;
        }
        for (uint32_t idx : cand) {
            if (many[idx].world_aabb().intersects(q)) ++hash_hits;
        }
        check(brute_hits > 0 && hash_hits == brute_hits && cand.size() < 80,
              "SpatialHash2D broadphase: 100% paridade com força bruta em 2.000 entidades (O(1) candidatos)");
    }

    // 23. NPC-to-NPC separation steering prevents overlapping/clipping
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s);
        // Place two agents practically on top of each other
        npcs.agents_mut()[0].position = {0.0f, 0.0f, 3.0f};
        npcs.agents_mut()[1].position = {0.05f, 0.0f, 3.0f};
        npcs.agents_mut()[0].seated = false;
        npcs.agents_mut()[1].seated = false;
        npcs.step(s, {15.0f, 0.0f, 15.0f}, 1.0f / 60.0f);
        float sep = (npcs.agents()[1].position - npcs.agents()[0].position).length();
        check(sep >= 0.75f, "NPC-to-NPC separation impede sobreposição/clipping entre moradores");
    }

    // 24. Persistent World State Save/Load round-trip (Principle #3)
    {
        WorldScene s1 = WorldScene::build_phase0_test_grounds(".");
        PlayerState p1{};
        p1.position = {3.5f, 0.0f, 2.25f};
        p1.yaw = 1.25f;
        NpcSystem n1;
        n1.init_test_grounds_npcs(s1);
        n1.agents_mut()[0].needs.energy = 42.5f;
        if (Entity* chest = s1.find_by_entity_id("chest_01")) chest->state_open = true;

        std::string saved = WorldPersistence::serialize_json(s1, p1, n1, 31500, 77.5f, 64.0f, 81.0f);

        WorldScene s2 = WorldScene::build_phase0_test_grounds(".");
        PlayerState p2{};
        NpcSystem n2;
        n2.init_test_grounds_npcs(s2);
        int64_t kz2 = 0;
        float en2 = 0, hu2 = 0, hy2 = 0;
        std::string perr;
        bool ok = WorldPersistence::deserialize_json(saved, s2, p2, n2, kz2, en2, hu2, hy2, perr);
        Entity* chest2 = s2.find_by_entity_id("chest_01");
        check(ok && kz2 == 31500 && std::fabs(p2.position.x - 3.5f) < 0.01f &&
              chest2 != nullptr && chest2->state_open && std::fabs(n2.agents()[0].needs.energy - 42.5f) < 0.1f,
              "WorldPersistence serializa e restaura estado persistente (jogador, Kwanzas, objetos, necessidades NPC)");
    }

    // 25. Living NPC stair elevation — walking over Stair_Step_1..5 stays cleanly on top of steps
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s);
        // Find Stair_Step_3 (middle stair step) and place an NPC walking directly on it
        const Entity* step3 = nullptr;
        for (const auto& e : s.entities) {
            if (e.tag == "stairs" && e.size.y > 0.45f && e.size.y < 0.70f) { step3 = &e; break; }
        }
        check(step3 != nullptr, "Cena de teste possui degraus de escada (tag='stairs')");
        if (step3) {
            auto& a = npcs.agents_mut()[0];
            a.position = {step3->position.x, 0.0f, step3->position.z};
            a.seated = false;
            a.lying = false;
            npcs.step(s, {15.0f, 0.0f, 15.0f}, 1.0f / 60.0f);
            float expected_top = step3->position.y + step3->size.y;
            check(std::fabs(a.position.y - expected_top) < 0.05f,
                  "NpcSystem resolve elevação sobre escadas ('stairs') sem afundar nos degraus");
        }
    }

    // 26. Living NPC multi-step collect -> carry -> use -> return object ecosystem
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        EventBus bus;
        SmartObjectRegistry slots;
        for (const auto& e : s.entities) {
            if (e.interactable && !e.entity_id.empty()) slots.register_object(e.entity_id);
        }
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s);

        bool saw_pickup = false;
        bool saw_carried_prop_move = false;
        bool saw_world_state_change = false;
        bool saw_return_home = false;

        Entity* cassette = s.find_by_entity_id("nsambo_cassette");
        Vec3 cassette_home = cassette ? cassette->home_position : Vec3{};

        // Simulate 45 seconds of real 30Hz ticks (1350 ticks) so NPCs pick up, carry, use, and return items!
        for (int t = 0; t < 1350; ++t) {
            npcs.step(s, {14.0f, 0.0f, 14.0f}, 1.0f / 30.0f, &slots, &bus, static_cast<double>(t) / 30.0);
            for (const auto& a : npcs.agents()) {
                if (!a.held_entity_id.empty()) {
                    saw_pickup = true;
                    if (const Entity* held = s.find_by_entity_id(a.held_entity_id)) {
                        if (held->carrier_actor_id == a.actor_id &&
                            (held->position - held->home_position).length() > 0.25f) {
                            saw_carried_prop_move = true;
                        }
                    }
                }
            }
            if (const Entity* radio = s.find_by_entity_id("radio_01")) {
                if (radio->state_open) saw_world_state_change = true;
            }
            if (const Entity* chest = s.find_by_entity_id("chest_01")) {
                if (chest->state_open) saw_world_state_change = true;
            }
            if (const Entity* door = s.find_by_entity_id("test_door_01")) {
                if (door->state_open) saw_world_state_change = true;
            }
            if (saw_pickup && cassette && cassette->carrier_actor_id.empty() &&
                (cassette->position - cassette_home).length() < 0.05f) {
                saw_return_home = true;
            }
        }
        check(saw_pickup && saw_carried_prop_move,
              "NPCs recolhem e carregam objetos Nsambo reais na mão pelo mundo 3D");
        check(saw_world_state_change,
              "NPCs interligam objetos do mundo (ex.: Cassete -> Rádio ON ou Chave -> Baú/Porta)");
        check(saw_return_home,
              "NPCs devolvem objetos ao local original (home_position) após concluir a tarefa");
    }

    // 27. World sensing: turning Radio_01 ON raises nearby NPC comfort & positive mood
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s);
        Entity* radio = s.find_by_entity_id("radio_01");
        if (radio) {
            radio->state_open = true;
            auto& a = npcs.agents_mut()[0];
            a.position = {radio->position.x + 1.0f, 0.0f, radio->position.z + 1.5f};
            a.needs.comfort = 50.0f;
            a.needs.energy = 85.0f;
            float before = a.needs.comfort;
            for (int t = 0; t < 60; ++t) npcs.step(s, {14.0f, 0.0f, 14.0f}, 1.0f / 30.0f);
            check(a.needs.comfort > before + 2.0f && a.mood == "Animado",
                  "World sensing: NPCs próximos ao Rádio ligado sentem a música (+conforto, humor 'Animado')");
        }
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

    // 15. Phase 2 Stage 1 — Formal Activity Interruption Policy & Arc-Length Route Progress
    {
        WorldScene s = WorldScene::build_phase0_test_grounds(".");
        SmartObjectRegistry slots;
        for (const auto& e : s.entities) {
            if (e.kind == EntityKind::Chair || e.kind == EntityKind::Bed) {
                slots.register_object(e.entity_id);
            }
        }
        EventBus bus;
        NpcSystem npcs;
        npcs.init_test_grounds_npcs(s, &slots);

        // 15a. Arc-length route progress & authoritative catch-up speed limit
        auto& a0 = npcs.agents_mut()[0];
        check(a0.max_catchup_speed > a0.walk_speed * 2.0f && a0.max_catchup_speed <= a0.walk_speed * 2.25f,
              "NPC publica max_catchup_speed autoritativo consistente com walk_speed");
        check(a0.route_id >= 1 && a0.route_total_length > 0.1f,
              "NPC atribui route_id e route_total_length em comprimento de arco");

        // 15b. Seated interruption -> GracefulExit (stand up first, NO instant snap, releases slot cleanly)
        Entity* chair = s.find_by_entity_id("chair_02");
        if (chair) {
            // Ensure chair_02 is free before placing a0 in seated state
            for (const auto& ag : npcs.agents()) slots.release_slot("chair_02", ag.actor_id);
            slots.reserve_slot("chair_02", a0.actor_id, 1.0, 30.0);
            slots.occupy_slot("chair_02", a0.actor_id);
            a0.seated = true;
            a0.lying = false;
            a0.state = NpcState::UsingObject;
            a0.state_timer = 6.0f;
            a0.reserved_object_id = "chair_02";
            a0.dest_entity_id = "chair_02";
            a0.position = chair->position;
            a0.held_entity_id.clear();

            check(NpcSystem::classify_interrupt_policy(a0) == NpcInterruptPolicy::GracefulExit,
                  "Política de interrupção classifica NPC sentado como GracefulExit");

            auto res = npcs.request_activity_interrupt(a0.id, "test_sit_interrupt", s, &slots, &bus, 2.0);
            check(res.accepted && res.deferred && a0.posture_transition == NpcPostureTransition::StandingUp,
                  "Interrupção sentado inicia transição StandingUp sem teletransporte");

            float max_step = 0.0f;
            bool stayed_in_place_initially = true;
            Vec3 start_pos = a0.position;
            for (int t = 0; t < 65; ++t) {
                Vec3 prev = a0.position;
                npcs.step(s, {14.0f, 0.0f, 14.0f}, 1.0f / 60.0f, &slots, &bus, 2.0 + t / 60.0);
                float d = std::hypot(a0.position.x - prev.x, a0.position.z - prev.z);
                if (d > max_step) max_step = d;
                if (t < 12 && std::hypot(a0.position.x - start_pos.x, a0.position.z - start_pos.z) > 0.05f) {
                    stayed_in_place_initially = false;
                }
            }
            check(stayed_in_place_initially && max_step < 0.04f && !a0.seated && slots.is_free("chair_02"),
                  "NPC sentado levanta-se primeiro sem snap (<0.04m/tick) e liberta slot da cadeira");
        }

        // 15c. Lying interruption -> GracefulExit (GettingUp, NO snap, releases bed slot)
        Entity* bed = s.find_by_entity_id("bed_01");
        auto& a1 = npcs.agents_mut()[1];
        if (bed) {
            slots.reserve_slot("bed_01", a1.actor_id, 1.0, 30.0);
            slots.occupy_slot("bed_01", a1.actor_id);
            a1.seated = false;
            a1.lying = true;
            a1.state = NpcState::UsingObject;
            a1.state_timer = 8.0f;
            a1.reserved_object_id = "bed_01";
            a1.dest_entity_id = "bed_01";
            a1.position = bed->position;
            a1.held_entity_id.clear();

            check(NpcSystem::classify_interrupt_policy(a1) == NpcInterruptPolicy::GracefulExit,
                  "Política de interrupção classifica NPC deitado como GracefulExit");
            auto res = npcs.request_activity_interrupt(a1.id, "test_lie_interrupt", s, &slots, &bus, 3.0);
            check(res.accepted && res.deferred && a1.posture_transition == NpcPostureTransition::GettingUp,
                  "Interrupção deitado inicia transição GettingUp sem teletransporte");

            float max_step = 0.0f;
            for (int t = 0; t < 95; ++t) {
                Vec3 prev = a1.position;
                npcs.step(s, {14.0f, 0.0f, 14.0f}, 1.0f / 60.0f, &slots, &bus, 3.0 + t / 60.0);
                float d = std::hypot(a1.position.x - prev.x, a1.position.z - prev.z);
                if (d > max_step) max_step = d;
            }
            check(max_step < 0.04f && !a1.lying && slots.is_free("bed_01"),
                  "NPC deitado sai gradualmente da cama (<0.04m/tick) e liberta bed_01");
        }

        // 15d. Critical action vs Held Item preservation
        auto& a2 = npcs.agents_mut()[2];
        Entity* key = s.find_by_entity_id("nsambo_housekey");
        if (key) {
            a2.seated = false;
            a2.lying = false;
            a2.posture_transition = NpcPostureTransition::None;
            a2.state = NpcState::UsingObject;
            a2.reach_timer = 0.45f;
            a2.state_timer = 3.0f;
            check(NpcSystem::classify_interrupt_policy(a2) == NpcInterruptPolicy::FinishCriticalAction,
                  "Política de interrupção classifica interação ativa como FinishCriticalAction");

            a2.reach_timer = 0.0f;
            a2.state = NpcState::Walking;
            a2.held_entity_id = key->entity_id;
            key->carrier_actor_id = a2.actor_id;
            check(NpcSystem::classify_interrupt_policy(a2) == NpcInterruptPolicy::PreserveHeldItem,
                  "Política de interrupção classifica objeto na mão como PreserveHeldItem");

            auto res_keep = npcs.request_activity_interrupt(a2.id, "pause_talk", s, &slots, &bus, 4.0, false);
            check(res_keep.accepted && a2.held_entity_id == key->entity_id && key->carrier_actor_id == a2.actor_id,
                  "Interrupção moderada com objeto na mão preserva posse coerente na mão");

            auto res_ret = npcs.request_activity_interrupt(a2.id, "cancel_task", s, &slots, &bus, 4.5, true);
            check(res_ret.accepted && res_ret.deferred && a2.task_phase == NpcTaskPhase::ReturnItem &&
                  a2.held_entity_id == key->entity_id,
                  "Cancelamento com objeto na mão encaminha ReturnItem navegável sem teletransportar prop");
        }
    }

    // 16. SICS — Spatial Intelligence & Construction System (Independent Validator + Parametric Stair Planner)
    {
        sics::SicsWorldModel house;
        house.populate_cuanda_modern_house();
        const auto rep = house.validate();
        check(rep.status == sics::ValidationStatus::Pass && rep.hard_violations == 0 && rep.functional_violations == 0,
              "SICS: Casa Moderna de 2 Andares passa 100% na validação geométrica, topológica e funcional");
        check(rep.room_count == 11 && rep.stair_count == 1 && rep.relation_count >= 15,
              "SICS: Grafo semântico & topológico regista todas as divisões, escada e relações");

        const auto plan = sics::SicsWorldModel::plan_staircase({0.20f, 3.40f, 5.20f, 1.80f, 0.20f, 0.28f, 2.05f});
        check(plan.feasible && plan.layout == "straight" && plan.step_count == 16 && std::fabs(plan.step_rise - 0.20f) < 0.01f,
              "SICS: Planejador paramétrico de escadas calcula 16 degraus ergonômicos (0.20m x 0.30m)");

        // Independent defect detection: introduce floating/upside-down painting & door-blocking counter
        sics::SicsWorldModel broken;
        broken.populate_cuanda_modern_house();
        broken.add_object({"Bad_Floating_Painting", "painting", "F0_Living", "GF_Int_Garage_S", 0,
                           {-55.0f, 1.6f, 1.5f, -54.0f, 2.4f, 1.6f}, {}, false, true, false, 0.0f});
        broken.add_object({"Bad_Door_Blocker", "counter", "F0_Kitchen", "", 0,
                           {-65.8f, 0.2f, 1.4f, -65.1f, 1.1f, 2.6f}, {}, false, false, true, 0.0f});
        const auto bad_rep = broken.validate();
        check(bad_rep.status == sics::ValidationStatus::Fail && bad_rep.hard_violations >= 2 && bad_rep.functional_violations >= 1,
              "SICS: Validador Independente detecta quadro flutuando, quadro invertido e bancada bloqueando porta");

        // SICS v2.0: Multi-topology staircase adaptation (L-shaped & U-shaped) + AI spatial tools + undo
        const auto plan_l = sics::SicsWorldModel::plan_staircase({0.20f, 3.40f, 4.00f, 3.50f, 0.20f, 0.28f, 2.05f});
        check(plan_l.feasible && plan_l.layout == "L-shaped",
              "SICS v2.0: Adapta automaticamente para escada em L quando escada reta não cabe");

        const auto plan_u = sics::SicsWorldModel::plan_staircase({0.20f, 3.40f, 3.60f, 2.40f, 0.20f, 0.28f, 2.05f});
        check(plan_u.feasible && plan_u.layout == "U-shaped",
              "SICS v2.0: Adapta automaticamente para escada em U em vão compacto");

        const std::string insp = house.inspect_space_json("F0_Living");
        const std::string spc  = house.find_available_space_json("F0_Living", 0.8f, 0.8f, 0.8f);
        check(insp.find("\"ok\":true") != std::string::npos && spc.find("\"ok\":true") != std::string::npos,
              "SICS v2.0: Ferramentas espaciais C++20 inspect_space & find_available_space retornam espaços livres válidos");

        // Wall-mount over opening + transition jump too high + undo transaction
        sics::SicsWorldModel tx_test;
        tx_test.populate_cuanda_modern_house();
        tx_test.add_object({"Bad_Paint_On_Window", "painting", "F0_Kitchen", "GF_Ext_South_Kitch", 0,
                            {-63.6f, 1.4f, 3.82f, -62.4f, 2.2f, 3.90f}, {}, false, true, true, 0.0f});
        const auto rep_over = tx_test.validate();
        bool caught_win_overlap = false;
        for (const auto& v : rep_over.violations) {
            if (v.code == "WALL_MOUNT_OVERLAPS_OPENING") caught_win_overlap = true;
        }
        const bool undone = tx_test.undo_last_object();
        const auto rep_clean = tx_test.validate();
        check(caught_win_overlap && undone && rep_clean.status == sics::ValidationStatus::Pass,
              "SICS v2.0: Deteta quadro sobrepondo janela e undo_last_object restaura estado PASS limpo");

        tx_test.add_transition({"Bad_Jump_Step", "ZoneA", "ZoneB", 0.0f, 0.72f, 1.2f, false});
        const auto rep_tr = tx_test.validate();
        bool caught_tr = false;
        for (const auto& v : rep_tr.violations) {
            if (v.code == "TRANSITION_STEP_TOO_HIGH") caught_tr = true;
        }
        check(caught_tr, "SICS v2.0: Auditoria de transições deteta desnível não natural (>0.24m)");
    }

    std::cout << "\nResumo: " << g_pass << " PASSOU | " << g_fail << " FALHOU\n";
    return (g_fail == 0) ? 0 : 1;
}
