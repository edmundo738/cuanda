# Changelog — Cúanda

Todas as alterações relevantes do projeto são documentadas neste ficheiro.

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
