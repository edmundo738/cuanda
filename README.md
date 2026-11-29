# Cúanda

Jogo 3D sandbox de mundo aberto ambientado em **Cúanda**, uma cidade fictícia inspirada na geografia, arquitetura e cultura de Luanda, Angola. Vive como quiseres: trabalha, estuda, explora, cria relações e enfrenta escolhas. Respeita a lei ou sofre as consequências. Um mundo artesanal de **60 km²**, em estilo **PSX/PS1 modernizado**, alimentado pela **Cúanda Engine (C++20 Core + Rust Gameplay ABI + WebGL2 PSX Viewport)**.

---

## Arquitetura do Projeto

- **Cúanda Engine (`engine/`):**
  - `engine/cpp/`: núcleo nativo em **C++20** (matemática 3D, loader nativo `.glb`/glTF 2.0, física 3D com salto/escadas/escalada/raycast, rasterizador 3D por software com near-plane clipping para self-tests headless, C ABI `cuanda_ffi.h` e servidor HTTP POSIX).
  - `engine/rust/cuanda_gameplay/`: módulo **Rust** (economia em Kwanzas, necessidades vitais, consequências legais e mapeamento determinístico dos setores manuais de 60 km², ligado via `extern "C"`).
  - `engine/viewer/`: viewport **WebGL2 PSX-modernizado** servido em tempo real pela engine C++ (`0.0.0.0:8080`).
- **Mundo Principal (`Cuanda_Main` — 60 km²):** construído manualmente a partir de uma planta-mestra única (geografia completa primeiro, cidade progressivamente por cima).
- **Laboratório de Testes (`Cuanda Test Grounds`):** mapa independente para desenvolver e validar mecânicas antes de integrar no mundo principal.
- **Manual do Agente:** ver [`AGENT_INSTRUCTIONS.md`](AGENT_INSTRUCTIONS.md).
- **Catálogo de Assets:** ver [`docs/ASSET_CATALOG.md`](docs/ASSET_CATALOG.md).
- **Repositório Externo Oficial de Assets:** [`edmundo738/Nsambo` (`game-assets/`)](https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets).

---

## Compilar e Executar a Cúanda Engine

```bash
# Compila C++20 (+ liga o módulo Rust automaticamente se cargo estiver instalado) e executa testes
./scripts/tools/build_engine.sh

# Inicia o servidor da engine + viewport WebGL2 ao vivo em http://0.0.0.0:8080
./build/cuanda_engine --serve --host 0.0.0.0 --port 8080 --root .
```

### Controlos no Viewport ao Vivo
- **Clique / Arrastar:** rodar câmara
- **W / A / S / D:** mover · **Shift:** correr
- **Espaço:** saltar ou escalar o muro terracota de 1,40 m
- **E:** abrir/fechar a porta interativa (mirar à distância de interação)
- **P:** alternar PSX vertex snap · **R:** repor posição inicial

---

## Estado Atual

- **Engine v0.1 + Fase 0:** núcleo C++20 compilado e validado (19/19 testes), loader GLB validado em `tests/phase0_smoke/reference_cube_1m.glb`, self-test visual 3D validado (`tests/engine/render_test_output.png`), crate Rust FFI pronto e servidor ao vivo ativo. Ver [`docs/testing/engine_phase0_report.md`](docs/testing/engine_phase0_report.md).
- **Próximo passo:** confirmar a decisão `DEC-PEND-001` (definição exata dos 60 km²: terra + costa/baía vs só terra firme) para iniciar a **Fase 1 — Planta-Mestra e Geografia completa de Cúanda**.
