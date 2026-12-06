# KNOWN_ISSUES.md — Problemas Confirmados e Limitações Conhecidas

> Todos os problemas abaixo foram verificados diretamente no código ou em execução. Nenhum problema conhecido é ocultado.

---

## 1. Problemas Estruturais e Funcionais Abertos

| ID | Severidade | Sistema / Ficheiros | Descrição Comprovada | Marco Alvo |
| --- | --- | --- | --- | --- |
| **BUG-001** | **Crítica** | `engine/cpp/src/{physics,npc,server}.cpp` vs `engine/viewer/renderer.js:473–1125` | **Arquitetura dividida (*Split-Brain*) C++20 vs JS:** física e IA dos NPCs existem duplicadas em C++ e JS. `/api/sync` não executa `npcs_.step` nem sincroniza `state_open` (portas, baú, rádio), fazendo o estado do servidor divergir do browser. | **M1.3 → M2** |
| **BUG-002** | **Alta** | `engine/cpp/src/rasterizer.cpp:29–39` e `engine/viewer/renderer.js:352–375` | **Desalinhamento visual de rampas com `ramp_dir != 0`:** a física (`ecs.hpp:58–65`) suporta `ramp_dir` 0..3 (`-Z, +Z, +X, -X`), mas tanto o rasterizador C++ como `createUnitRampVAO()` em WebGL2 desenham apenas cunhas a subir para `-Z`. | **M2** |
| **BUG-003** | **Alta** | `engine/cpp/include/cuanda/ecs.hpp:49–53` e `engine/viewer/renderer.js:491` | **Colisores ignoram `rotation_y`:** `world_aabb()` não transforma a caixa pela rotação Y; rodar móveis ou estruturas altera apenas o visual. Além disso, o colisor do jogador é AABB e não cápsula. | **M2** |
| **BUG-004** | **Alta** | `engine/cpp/src/glb_loader.cpp` | **Loader `.glb` não lê materiais nem texturas embutidas/externas:** `FlashLight_Set_5_BaseColor.png` e texturas glTF são ignoradas; props `.glb` usam texturas genéricas do `TextureBaker`. | **M2** |
| **BUG-005** | **Alta** | `engine/cpp/src/npc.cpp:390–392` e `engine/viewer/renderer.js:1065–1067` | **Condição de corrida em assentos de NPCs:** sem `SmartObject`/`reserveSlot`, dois NPCs podem escolher e sentar-se simultaneamente na mesma cadeira (`Chair_01`). | **M2 / M3** |
| **BUG-006** | **Média** | `engine/cpp/src/npc.cpp:243,426` e `engine/viewer/renderer.js:995,1105` | **Navegação NPC limitada:** NPCs ficam fixos em `y = 0` (não sobem rampas/escadas), usam apenas repulsão suave sem resolução física sólida e só recuperam de bloqueio quando `state_timer` (14–15 s) expira. | **M3 / M4** |
| **BUG-007** | **Média** | `engine/cpp/include/cuanda/scene_io.hpp:3` ↔ `engine/cpp/src/ecs.cpp:2` e `physics.cpp:154` | **Acoplamentos indevidos:** ciclo indireto `ecs.cpp -> scene_io.hpp -> ecs.hpp`; regras de interação (`handle_interaction`) embutidas em `physics.cpp`; `npc.hpp` acoplado a `physics.hpp`; `Entity::id` sequencial volátil e `kind` como inteiro mágico (`0..10`). | **M1.3 → M2** |
| **BUG-008** | **Média** | `engine/cpp/src/server.cpp` | **Segurança do servidor HTTP:** escuta `0.0.0.0:8080` com `CORS: *` sem opção segura por defeito (`127.0.0.1`), sem limite estrito de `Content-Length`/JSON malformado (`400`/`413`) e sem proteção `--dev-tools` para endpoints de mutação. | **M1.3 / M1.4** |
| **BUG-009** | **Média** | `engine/viewer/renderer.js` (1 537 linhas) | **Monólito JS:** renderer WebGL2, shaders, mobiliário, NPCs 3D, Web Audio, input, física e IA convivem num único ficheiro sem separação de módulos nem *Visual Style Layer* isolada. | **M2** |

---

## 2. Limitações de Ambiente (Sandbox Headless)

- **Ausência de `rustc` / `cargo` no sandbox:** `engine/rust/cuanda_gameplay/` não é compilado dentro do sandbox (coberto pelo fallback C ABI em `engine/cpp/src/cuanda_ffi.cpp`). Requer verificação com `cargo test` em máquina com Rust instalado.
- **Ausência de GPU e browser headless (`chromium`/`firefox`/`playwright`) no sandbox:** o agente não consegue capturar screenshots reais da renderização WebGL2 do browser dentro do sandbox. As inspeções visuais automatizadas usam o rasterizador software C++20 (`tests/engine/inspect_sheet.png`) e o *strip* de texturas (`tests/engine/textures_preview.png`). Qualquer validação visual final WebGL2 e de áudio Web Audio **requer avaliação humana no Live Preview**.

---

## 3. Problemas Resolvidos Recentemente (Verificados)

- **RES-001 (`2f28d08`):** `MAIN_FS` falhava a compilar em WebGL2 por falta de `precision highp sampler2DShadow;`, impedindo o registo do botão inicial de entrada. Corrigido + `send_all` TCP para payloads `> 64 KB` + registo imediato do overlay.
- **RES-002 (`3de6cf2`):** Salto colado a paredes/cantos e teleporte ao chão corrigidos em `physics.cpp` e `renderer.js` (validado pelos testes `Stress A–F` em `cuanda_tests`).
- **RES-003 (`3de6cf2`):** Sobreposição de `7,5 cm` entre `Sidewalk_South` e `Elevated_Deck` detetada pelo `SceneAuditor` e corrigida (`0 erros, 0 avisos`).
