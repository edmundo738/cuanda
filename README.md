# Cúanda

Jogo 3D sandbox de mundo aberto ambientado em **Cúanda**, uma cidade fictícia inspirada na geografia, arquitetura e cultura de Luanda, Angola. Vive como quiseres: trabalha, estuda, explora, cria relações e enfrenta escolhas. Respeita a lei ou sofre as consequências. Um mundo artesanal de **60 km²**, em estilo **PSX/PS1 modernizado**, alimentado pela **Cúanda Engine**.

---

## Hierarquia Arquitetural Oficial (`DEC-006`)

- **Motor Principal e Autoridade da Simulação — C++20 (`engine/cpp/`):** núcleo nativo sem dependências externas (matemática 3D, loader `.glb`, cena declarativa com hot-reload, física 3D, navegação `NavGrid2D`/A\*, auditoria geométrica `SceneAuditor`, *baking* determinístico de 10 texturas `TextureBaker`, rasterizador software 4-vistas para diagnóstico headless e servidor HTTP POSIX).
- **Módulo de Gameplay — Rust 2021 (`engine/rust/cuanda_gameplay/`):** economia em Kwanzas, necessidades vitais, consequências legais e mapeamento de setores 60 km², integrado via C ABI versionada (`cuanda_ffi.h`, com fallback C ABI em `cuanda_ffi.cpp` quando `cargo` está ausente).
- **Apresentação, Input e Predição Visual Controlada — WebGL2/JS (`engine/viewer/`):** viewport WebGL2 em tempo real (sombras `2048×2048` PCF 3×3, filtragem anisotrópica, camada estética PSX Modernizado com *dithering* Bayer 4×4 e áudio espacial Web Audio). *(Nota honesta: a migração completa para eliminar a cópia local de física/NPC em JS está registada em [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md#1-problemas-estruturais-e-funcionais-abertos) como `BUG-001`, agendada para M1.3 → M2.)*
- **Ferramentas Auxiliares — Godot 4 e Blender (`project.godot`, `tests/phase0_smoke/`):** ferramentas auxiliares de prototipagem e modelação 3D — **não** constituem um segundo motor principal concorrente.
- **Repositório Externo Oficial de Assets:** [`edmundo738/Nsambo` (`game-assets/`)](https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets) (inventário em [`docs/ASSET_CATALOG.md`](docs/ASSET_CATALOG.md)).

---

## Documentação Permanente do Projeto

| Documento | Finalidade |
| --- | --- |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Arquitetura implementada vs alvo e Contrato de Autoridade C++20 ↔ Browser |
| [`ENGINE_RULES.md`](ENGINE_RULES.md) | Os 10 princípios invioláveis, direção de dependências e regras de qualidade |
| [`DATA_CONTRACTS.md`](DATA_CONTRACTS.md) | Contratos atuais e especificação dos JSON Schemas versionados (M1.2) |
| [`ROADMAP.md`](ROADMAP.md) | Marcos M0–M6, estado real e critérios de saída |
| [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md) | Bugs estruturais confirmados (`BUG-001..009`) e limitações do sandbox |
| [`AGENT_CONTEXT.md`](AGENT_CONTEXT.md) | Guia operacional e comandos de diagnóstico para agentes de IA |
| [`AGENT_INSTRUCTIONS.md`](AGENT_INSTRUCTIONS.md) | Manual de visão criativa, dois mapas (`Cuanda_Main` + `Test Grounds`) e governança |
| [`docs/decisions/DECISIONS.md`](docs/decisions/DECISIONS.md) | Registo oficial de decisões aprovadas e pendentes (`DEC-PEND-001`) |

---

## Compilar, Testar e Executar

```bash
# Compila C++20 (+ liga Rust automaticamente se cargo estiver instalado) e executa testes
make -C engine all && ./build/cuanda_tests && ./build/cuanda_engine --audit

# Inicia o servidor da engine + viewport WebGL2 ao vivo em http://0.0.0.0:8080
./build/cuanda_engine --serve --host 0.0.0.0 --port 8080 --root .
```

### Controlos no Viewport ao Vivo (`Cuanda Test Grounds`)
- **Clique na tela (ou clique + arrastar):** rodar câmara
- **W / A / S / D:** mover · **Shift:** correr
- **Espaço:** saltar ou escalar o muro terracota de 1,40 m
- **E:** abrir/fechar porta e baú, sentar nas cadeiras, deitar na cama, ligar/desligar o rádio, examinar props PSX do *Nsambo* e conversar com os NPCs
- **P:** alternar camada visual PSX Modernizado · **R:** repor posição inicial

---

## Estado Atual

- **PR #1 integrado na `main` (`a55cab2`) + M0 aprovado:** Engine v0.3 validada com **28/28 testes C++20**, auditoria geométrica `PASS` (`35` entidades, `5` GLBs, `968` triângulos, `0` erros), folha diagnóstica 4-vistas (`tests/engine/inspect_sheet.png`) e 10 texturas C++20 (`tests/engine/textures_preview.png`). Ver [`docs/testing/engine_v03_report.md`](docs/testing/engine_v03_report.md).
- **Marco ativo:** **M1.1** concluído (alinhamento documental e Contrato de Autoridade); pronto para revisão antes de avançar para **M1.2 (JSON Schemas e validação)**.
- **Mundo Principal (`Cuanda_Main` 60 km²):** em pausa até conclusão de M1 e confirmação de `DEC-PEND-001`.
