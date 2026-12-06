# Changelog — Cúanda

Todas as alterações relevantes do projeto são documentadas neste ficheiro.

## [M1.1 — Documentação Arquitetural Permanente & Contrato de Autoridade] - 2026-11-28

### Adicionado
- Criados os 6 documentos técnicos permanentes na raiz, estritamente alinhados ao estado real do código:
  - `ARCHITECTURE.md`: arquitetura implementada vs arquitetura-alvo, mapa real de ficheiros, **Contrato Oficial de Autoridade da Simulação C++20 ↔ Browser** (6 pontos obrigatórios) e política de segurança HTTP.
  - `ENGINE_RULES.md`: constituição técnica (10 princípios invioláveis, direção de dependências, anti-autoengano e checklist por commit).
  - `DATA_CONTRACTS.md`: registo exato dos contratos atuais (`cuanda_ffi.h`, `Test_Grounds.cuanda.json`, HTTP) e especificação dos 6 JSON Schemas versionados para M1.2.
  - `ROADMAP.md`: estado real dos marcos Fase 0, v0.1–v0.3, M0 e portões condicionados M1.1–M1.4 / M2–M6.
  - `KNOWN_ISSUES.md`: inventário transparente de bugs confirmados (`BUG-001..009`), limitações do sandbox e problemas resolvidos (`RES-001..003`).
  - `AGENT_CONTEXT.md`: guia operacional de comandos, ferramentas de diagnóstico e regras anti-autoengano para qualquer agente de IA.

### Alterado
- `README.md`, `AGENT_INSTRUCTIONS.md` e `docs/decisions/DECISIONS.md` (`DEC-006`, `DEC-007`, `DEC-008`): eliminada a contradição Godot vs Cúanda Engine e atualizadas referências de v0.1 para v0.3 / M1.1.

## [Engine v0.3 — Estabilidade Física, PSX Modernizado Coerente, Zona Doméstica, NPCs A* & Props Nsambo] - 2026-11-28

### Corrigido (Física & Colisões)
- **Resolução de colisões reestruturada (`physics.{hpp,cpp}` + `renderer.js`):** substituída comparação inclusiva por intervalo aberto estrito (`<`/`>`), adicionada *skin width* (`2 mm`), *clamping* exato à face de contacto, depenetração horizontal MTV em 2 passagens para múltiplos objetos/cantos e *inset* vertical (`8 mm`) que elimina definitivamente ficar preso em paredes/cantos e teleportes abruptos para o chão ao saltar.
- **Rampa inclinada e escadas contínuas:** novo solver `Ramp` com amostragem na pegada do jogador e prioridade a pisos superiores (`Elevated_Deck`), eliminando o empurrão para baixo ao subir planos inclinados e degraus.

### Melhorado (Gráficos & APIs)
- **UVs locais alinhadas por objeto:** faixa tracejada da estrada perfeitamente centrada, tijolos alinhados e porta/tampa do baú sem *texture swimming*.
- **Estética PSX Modernizado coerente:** removido o *vertex snapping* destrutivo sobre quads gigantes; mantido o caráter retro com *dithering* ordenado Bayer 4×4, quantização suave, filtragem anisotrópica até 8× e sombras `2048×2048` PCF 3×3.
- **Documentação de avaliação de APIs (`docs/design/graphics_architecture.md`):** análise comparativa Vulkan vs DirectX vs WebGL2 justificando a permanência do WebGL2 no frontend atual e Vulkan/`wgpu` no futuro executável nativo de 60 km².
- **3 novas texturas C++20 (`texture_baker.cpp`):** `wood_light`, `fabric` e `metal_dark` (total: 10 texturas validadas).

### Adicionado (Objetos Domésticos, NPCs Inteligentes & Assets Nsambo)
- **Zona Doméstica Interativa no `Test_Grounds.cuanda.json`:** mesas (`Table_01/02`), cadeiras sentáveis (`Chair_01/02`), cama com descanso/recuperação de energia (`Bed_01`), baú com tampa articulada e recompensa em Kwanzas (`Chest_01`), rádio com LED e áudio espacial Web Audio (`Radio_01`), e rampa inclinada (`Ramp_Slope_01`).
- **4 props `.glb` reais reutilizados de `edmundo738/Nsambo/game-assets` (`assets/props/nsambo/`):** `FlashLight_Set_5_1.glb` (com auto-alinhamento Y), `psx_cassette_tape.glb`, `psx_house_key.glb` e `psx_torn_note_page.glb`; corrigido `scripts/tools/fetch_nsambo_assets.sh` (`--no-cone`).
- **Sistema Escalável de NPCs Inteligentes (`npc.{hpp,cpp}` + `renderer.js`):** 3 moradores 3D articulados (**Mateus**, **Ana**, **Kito**) com grelha de navegação `NavGrid2D` + pathfinding **A***, desvio de obstáculos, uso de cadeiras/objetos, socialização entre NPCs e reação/conversa com o jogador (`[E]`).
- **Suite expandida (`engine/cpp/tests/test_engine.cpp`):** 28/28 testes aprovados cobrindo os 6 cenários críticos de estresse físico, interações domésticas e IA de NPCs + relatório em `docs/testing/engine_v03_report.md`.

## [Engine v0.2 — AI-Native C++20 Engine & Física AAA 120 Hz] - 2026-11-28

### Adicionado
- **Física AAA 120 Hz local com interpolação de render (ZERO lag de rede):** aceleração/fricção natural, *coyote time* (120 ms), *jump buffer* (140 ms), amortecimento vertical suave em escadas, escalada/mantle em curva suave (0,24 s), *head-bob* subtil, *landing impact dip* com mola e *sprint FOV kick* (`68° -> 74,5°`).
- **Ferramentas AI-Native no binário C++20 (`engine/cpp/`):**
  - `scene_io.{hpp,cpp}` + `world/test_world/Test_Grounds.cuanda.json`: cenas artesanais declarativas com **hot-reload** (`POST /api/reload`).
  - `auditor.{hpp,cpp}` (`--audit`, `GET /api/audit`): auditoria geométrica automática em C++20 que deteta objetos flutuantes, colisores sobrepostos/z-fighting, escalas inválidas e GLBs em falta.
  - `texture_baker.{hpp,cpp}` (`GET /api/tex/<mat>.bmp`): gerador determinístico C++20 de 7 texturas seamless estilo PSX modernizado (`asphalt`, `concrete`, `terracotta`, `wood`, `sandstone`, `plaster`, `glb_checker`).
  - `SoftwareRasterizer::render_inspect_sheet` (`--inspect-sheet`): folha diagnóstica automática de 4 vistas (Hero 3/4, Planta Topo, Alçado Lateral, Visão do Jogador) para inspeção visual pela IA.
  - `--inspect-glb <path>`: inspetor rápido de `.glb` para validar assets do repositório Nsambo.
- **Renderer WebGL2 v2 (`engine/viewer/renderer.js`):** Shadow Map direcional `1024×1024` com filtro PCF 3×3, Sky Dome procedural com disco solar, texturas C++20 mapeadas em espaço do mundo, porta com rotação suave na dobradiça e sincronização assíncrona (`/api/sync`).

### Corrigido
- Eliminado o bloqueio do movimento/salto por latência HTTP (`POST /api/input` por frame) que causava travadinhas.
- Corrigida sobreposição de 10 cm em `DoorFrame_Lintel` detetada automaticamente pelo novo `SceneAuditor` C++20.
- Corrigida referência pendente em `SceneIO::load_from_file` (`std::string content = ss.str()`).

## [Engine v0.1 — Cúanda Engine (C++20 + Rust ABI)] - 2026-11-28

### Adicionado
- `engine/cpp/`: núcleo nativo C++20 com matemática 3D, parser binário glTF 2.0 (`.glb`), ECS/cena artesanal, física 3D (gravidade, salto, subida de escadas, escalada/mantle de muros, raycast de portas), rasterizador 3D software com clipping Sutherland–Hodgman, C ABI (`cuanda_ffi.h`) e servidor HTTP POSIX (`0.0.0.0:8080`).
- `engine/cpp/tests/test_engine.cpp`: suite de 19 testes automatizados (19/19 aprovados).
- `engine/rust/cuanda_gameplay/`: crate Rust 2021 (`economy`, `needs`, `law`, `streaming`) alinhado à C ABI `cuanda_ffi.h` com testes unitários.
- `engine/viewer/`: viewport WebGL2 PSX-modernizado em tempo real servido diretamente pelo binário C++20.
- `scripts/tools/build_engine.sh`: script de compilação híbrida (liga Rust automaticamente se `cargo` existir).
- `docs/testing/engine_phase0_report.md` e `tests/engine/render_test_output.png`: relatório técnico e captura visual validada da engine.

## [Fase 0 — Preparação] - 2026-11-28

### Adicionado
- `AGENT_INSTRUCTIONS.md`: manual principal consolidado (regras de operação, arquitetura de dois mapas, catálogo de assets e regra do repositório externo `edmundo738/Nsambo/game-assets`).
- `project.godot`: projeto base Godot 4 (`config_version=5`, `4.7`, renderer `gl_compatibility`).
- `tests/phase0_smoke/Phase0_SmokeTest.tscn` e `tests/phase0_smoke/phase0_smoke_test.gd`: cena 3D e script de smoke test para validar Godot 4, escala em metros e importação GLB.
- `tests/phase0_smoke/reference_cube_1m.glb` e `tests/phase0_smoke/validate_phase0.py`: cubo de referência 1m×1m×1m em glTF 2.0 (normais externas, UVs, textura embutida) e validador automatizado da Fase 0.
- `scripts/tools/install_godot.ps1` e `scripts/tools/install_godot.sh`: instaladores oficiais do Godot 4.7.2-stable (Windows x64 e Linux x86_64) com verificação SHA-512 e execução automática do smoke test.
- `scripts/tools/fetch_nsambo_assets.sh`: utilitário para listar e transferir assets sob demanda do repositório `edmundo738/Nsambo` (`game-assets/`).
- `docs/ASSET_CATALOG.md`: catálogo oficial de assets e inventário inicial de `Nsambo/game-assets`.
- `docs/testing/phase0_environment_report.md`: relatório técnico completo de diagnóstico do ambiente e testes da Fase 0.
- `docs/decisions/DECISIONS.md`: registo de decisões aprovadas e decisões pendentes.

### Alterado
- `.gitignore`: adicionadas regras para binários locais (`tools/godot/`, `tools/blender/`, `tools/nsambo_cache/`), backups do Blender (`*.blend1`, `*.blend2`) e ambientes Python locais.
- `README.md`: atualizado com arquitetura do projeto, instruções de instalação do Godot 4 e catálogo de assets.
