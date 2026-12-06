# ARCHITECTURE.md — Arquitetura da Cúanda Engine

> **Regra de veracidade:** este documento separa estritamente o que está **[IMPLEMENTADO]** no código atual (`2f28d08`), o que está **[EM MIGRAÇÃO]** e o que está **[PLANEADO — NÃO IMPLEMENTADO]**. Nenhuma funcionalidade futura é apresentada como existente.

---

## 1. Decisão Arquitetural Oficial (Autoridade & Tecnologias)

Decisão registada em `docs/decisions/DECISIONS.md` (`DEC-006`):

| Camada / Tecnologia | Papel Oficial | Estado Atual |
| --- | --- | --- |
| **C++20 (`engine/cpp/`)** | **Motor principal e autoridade única da simulação** (entidades, física, navegação, IA, eventos, interações, carregamento `.glb`, auditoria de cena, *baking* de texturas, rasterizador software de diagnóstico) | **[IMPLEMENTADO — em consolidação de autoridade em M1/M2]** |
| **JavaScript + WebGL2 (`engine/viewer/`)** | **Camada de apresentação, captura de input, áudio Web Audio e predição visual controlada.** Não deve operar como segunda simulação independente | **[EM MIGRAÇÃO — atualmente contém cópia local de física/NPC (`KNOWN_ISSUES.md#BUG-001`)]** |
| **Rust 2021 (`engine/rust/cuanda_gameplay/`)** | **Módulo de regras de gameplay** (economia em Kwanzas, necessidades vitais, lei/procurado, mapeamento de setores 60 km²) ligado via C ABI versionada (`cuanda_ffi.h`) | **[IMPLEMENTADO — fallback C ABI ativo em `cuanda_ffi.cpp` quando `cargo` está ausente]** |
| **Godot 4 & Blender (`project.godot`, `tests/phase0_smoke/`)** | **Ferramentas auxiliares** (prototipagem rápida, modelação 3D e exportação `.glb`). **Não são** um segundo motor concorrente | **[AUXILIAR]** |
| **Repositório Externo de Assets (`edmundo738/Nsambo/game-assets`)** | **Fonte oficial de assets do criador** (`scripts/tools/fetch_nsambo_assets.sh`, `docs/ASSET_CATALOG.md`) | **[ATIVO — 4 props `.glb` integrados em `assets/props/nsambo/`]** |

---

## 2. Arquitetura Real Implementada Hoje (Estado `v0.3`)

```text
  ┌─────────────────────────────────────────────────────────────────────┐
  │            Navegador (engine/viewer/index.html + renderer.js)       │
  │  WebGL2 (2048x2048 PCF, anisotrópico 8x, Bayer 4x4) + Web Audio     │
  │  [DIVIDA TÉCNICA BUG-001]: ainda executa cópia local de física/NPC  │
  └───────────────┬───────────────────────────────────▲─────────────────┘
                  │ POST /api/sync (250 ms)           │ GET /api/scene, /api/tex/*.bmp
                  ▼                                   │
  ┌───────────────────────────────────────────────────┴─────────────────┐
  │        EngineServer — HTTP POSIX (engine/cpp/src/server.cpp)        │
  │   Mantém WorldScene, PhysicsWorld, NpcSystem, PlayerState, FFI      │
  └──┬────────────┬──────────────┬──────────────┬─────────────┬─────────┘
     │            │              │              │             │
     ▼            ▼              ▼              ▼             ▼
 physics.cpp   npc.cpp      auditor.cpp   texture_baker  cuanda_ffi.cpp
 (AABB/Ramp/  (NavGrid2D   (SceneAuditor) (10 BMP 128²)  ──► Rust ABI
  Postures)    + A* FSM)                                 (cuanda_gameplay)
     │            │              │
     └──────┬─────┴──────┬───────┘
            ▼            ▼
        ecs.hpp  ◄──► scene_io.cpp ──► Test_Grounds.cuanda.json
            │            │
            ▼            ▼
      glb_loader.cpp ──► math.hpp          rasterizer.cpp (4-view PPM)
```

### Mapa exato dos ficheiros de código ativos

| Módulo | Ficheiros reais | Responsabilidade atual |
| --- | --- | --- |
| Matemática 3D | `engine/cpp/include/cuanda/math.hpp` | `Vec2`, `Vec3`, `Mat4`, `AABB`, `Ray`, `ray_intersect_aabb` |
| Loader glTF 2.0 | `engine/cpp/include/cuanda/glb_loader.hpp`, `src/glb_loader.cpp` | Parse binário `.glb` (posições, normais, `TEXCOORD_0`, índices). **Não carrega texturas embutidas (`BUG-004`)** |
| Modelo de Entidades | `engine/cpp/include/cuanda/ecs.hpp`, `src/ecs.cpp` | Struct `Entity` (`uint32_t id` sequencial), `WorldScene`, `ramp_height_at` |
| I/O de Cenas | `engine/cpp/include/cuanda/scene_io.hpp`, `src/scene_io.cpp` | Parser JSON próprio, auto-grounding `minY -> 0`, hot-reload |
| Física | `engine/cpp/include/cuanda/physics.hpp`, `src/physics.cpp` | AABB estrito (`<`/`>`), skin `2 mm`, depenetração MTV, rampa, escada, mantle, raycast, posturas |
| Navegação & NPCs | `engine/cpp/include/cuanda/npc.hpp`, `src/npc.cpp` | `NavGrid2D` (`0,5 m`), A\* 8-direções, 3 agentes (`Mateus`, `Ana`, `Kito`), FSM básica |
| Auditoria & Diagnóstico | `engine/cpp/include/cuanda/auditor.hpp`, `src/auditor.cpp`, `src/rasterizer.cpp`, `src/main.cpp` | `--audit`, `--self-test`, `--inspect-sheet` (4 vistas), `--inspect-glb` |
| Texturas | `engine/cpp/include/cuanda/texture_baker.hpp`, `src/texture_baker.cpp` | 10 texturas determinísticas `128×128` BMP servidas em `/api/tex/<mat>.bmp` |
| Gameplay Rust / C ABI | `engine/cpp/include/cuanda/cuanda_ffi.h`, `src/cuanda_ffi.cpp`, `engine/rust/cuanda_gameplay/src/*.rs` | Economia (Kwanzas), necessidades, procurado, setores `10 km × 6 km` |
| Servidor HTTP | `engine/cpp/include/cuanda/server.hpp`, `src/server.cpp` | Servidor POSIX single-threaded com `send_all` |
| Viewport WebGL2 | `engine/viewer/index.html`, `engine/viewer/renderer.js` | Renderização WebGL2, mobiliário composto, NPCs articulados, Web Audio, HUD |

---

## 3. Arquitetura-Alvo (Mundo Vivo — Migração M1 → M6)

```text
  [ AGENTE DE IA / FERRAMENTAS ]
     └── Engine Agent Interface (EAI): Entity/Physics/NPC/Event Inspectors + Test Runner
               │ (leitura/comandos validados)
               ▼
  [ GAME RUNTIME (C++20 + Rust ABI) ]
     Player · NPC AI (Perception + Utility AI + FSM) · Interaction · SmartObjects ·
     Inventory · Social/Memory · Economy · Missions · World Simulation
               │ (via APIs tipadas e Event Bus — sem acesso interno direto)
               ▼
  [ CORE ENGINE SERVICES (C++20) ]
     EntityRegistry (IDs estáveis) · EventBus · Fixed Clock · Physics Service ·
     Navigation Service · Persistence (Save/Load) · Structured Logger
               │
               ▼
  [ PLATFORM & PRESENTATION ABSTRACTION ]
     WebGL2 Frontend (ativo) · Visual Style Layer (PSX / Retro / Modern) ·
     Input · Web Audio · [Futuro nativo: Vulkan / wgpu]
```

### Separação da Estética Gráfica (`DEC-007`)
A estética **PSX Modernizado** é uma **camada de apresentação configurável** (*Visual Style Layer*), nunca um backend gráfico nem lógica de jogo. Alterar o estilo visual (PSX, Retro, Moderno) não altera física, navegação, interações nem decisões dos NPCs.

---

## 4. Contrato Oficial de Autoridade da Simulação e Sincronização (C++20 ↔ Browser)

Este contrato resolve estruturalmente o *Split-Brain* (`BUG-001`) e define a regra que será implementada progressivamente em **M1.3 → M2**:

| Responsabilidade | Autoridade Oficial | Papel do Browser (JS/WebGL2) |
| --- | --- | --- |
| **1. Posição do Jogador** | **C++20 (`PhysicsWorld`)** é a autoridade final | Envia pacotes de input sequenciados (`seq`, `forward`, `right`, `yaw`, `pitch`, `sprint`, `jump`, `interact`, `dt`). Executa **apenas predição visual local controlada** do jogador para resposta imediata a 60–120 FPS e reconcilia contra `(ack_seq, authoritative_pos)` devolvido pelo C++20. |
| **2. Física e Colisões** | **C++20 (`PhysicsWorld`)** com timestep fixo determinístico (`1/60 s` ou `1/120 s` via `SimulationClock`) | Nunca altera o estado autoritativo de colisores, portas ou entidades. Se o erro entre posição predita e autoritativa exceder `0,15 m` (snap) ou `0,02 m` (interpolação suave), o cliente corrige para o estado C++20. |
| **3. Atualização dos NPCs** | **C++20 (`NpcSystem` + `Navigation` + `SmartObjects`)** | **Elimina-se a cópia independente da IA em JS.** O cliente recebe snapshots leves (`id, pos, yaw, state, seated, walk_phase, speech`) a 15–20 Hz e apenas interpola suavemente a renderização e o balanço dos membros. |
| **4. Interações (Portas, Cadeiras, Cama, Baú, Rádio, Itens)** | **C++20 (`InteractionSystem` + `SmartObjects` + `Inventory`)** | Envia pedido explícito `ActionRequest { seq, actor_id, target_entity_id, action }` (ou flag `interact`). Só reproduz estado definitivo (abrir baú, sentar, somar Kwanzas, recolher item) mediante `ActionResult` devolvido pelo C++20. |
| **5. Comunicação de Eventos** | **C++20 (`EventBus`)** com `event_id` monotónico e `timestamp` de simulação | O cliente recebe os eventos desde `last_event_seq` (ex.: `DOOR_TOGGLED`, `CHEST_OPENED`, `RADIO_TOGGLED`, `NPC_SPOKE`, `ITEM_COLLECTED`) para acionar feedback visual/sonoro (Web Audio do rádio, notificações HUD) sem recalcular regras. |
| **6. Recuperação de Perda de Sincronização (*Desync Recovery*)** | **C++20** mantém `state_revision` monotónico | Se o cliente detetar salto de `state_revision`, perda de ligação ou erro de posição `> 0,5 m`, pede `GET /api/snapshot` completo, descarta inputs pendentes anteriores a `ack_seq`, repõe entidades/NPCs/jogador e regista evento `CLIENT_RESYNCED` no log. |

---

## 5. Política de Segurança e Limites do Servidor HTTP (`server.cpp`)

Estado atual (`BUG-008`): o servidor escuta `0.0.0.0:8080` com `Access-Control-Allow-Origin: *`, sem limite rígido de taxa e sem proteção diferenciada para endpoints de mutação/diagnóstico.

Regras obrigatórias para implementação em **M1.3/M1.4**:
1. **Bind configurável com padrão seguro:** padrão local `127.0.0.1:8080`; o modo `--host 0.0.0.0` (necessário para o Live Preview em sandbox) deve ser explícito via CLI e registado no arranque.
2. **CORS restrito por configuração:** permitir apenas origens explicitamente configuradas (localhost / domínio do preview E2B) em vez de `*` irrestrito em produção.
3. **Validação estrita e limites de payload:** rejeitar pedidos com `Content-Length > 64 KiB` (`413 Payload Too Large`), `Content-Type` inválido (`415`), JSON malformado (`400`) e métodos não suportados (`405`).
4. **Separação de endpoints de leitura vs mutação (EAI):** endpoints de mutação de teste (`/api/eai/test/*`, `/api/reload`, `/api/reset`) só ficam ativos quando o servidor arranca com flag explícita `--dev-tools` (ou token local de sessão), e nunca expõem caminhos arbitrários do sistema de ficheiros.
