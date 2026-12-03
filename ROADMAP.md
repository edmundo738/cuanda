# ROADMAP.md — Plano de Engenharia da Cúanda Engine

Este documento regista o estado real de cada marco e as condições de aprovação antes de avançar para a fase seguinte.

---

## Marcos Concluídos / Integrados na `main`

| Marco | Commits / PR | Estado | Evidência Principal |
| --- | --- | --- | --- |
| **Fase 0 — Preparação** | `567e0ed` (PR #1) | **Concluído** | `AGENT_INSTRUCTIONS.md`, `docs/ASSET_CATALOG.md`, cubo `1m` GLB, instaladores Godot, `fetch_nsambo_assets.sh` |
| **Engine v0.1 — Núcleo C++20 + Rust ABI** | `d7b851e` (PR #1) | **Concluído** | `engine/cpp/`, `engine/rust/cuanda_gameplay/`, 19/19 testes, WebGL2 base |
| **Engine v0.2 — Ferramentas AI-Native** | `fb60839` (PR #1) | **Concluído** | `SceneIO`, `SceneAuditor`, `TextureBaker`, `--inspect-sheet` 4 vistas, `--inspect-glb` |
| **Engine v0.3 — Física, PSX, Zona Doméstica, NPCs & Nsambo** | `3de6cf2`, `2f28d08` (PR #1) | **Concluído (com dívidas registadas em `KNOWN_ISSUES.md`)** | 28/28 testes C++20, 4 props `.glb` do `Nsambo`, hotfix `sampler2DShadow` + `send_all` |
| **M0 — Auditoria Técnica Completa** | Revisão M0 | **Aprovado como diagnóstico** | Inventário real, identificação do *split-brain* C++/JS e lacunas estruturais |

---

## Marco Ativo: M1 — Contratos e Infraestrutura Central (Aprovação Condicionada)

| Subfase | Escopo | Estado | Critério de Saída |
| --- | --- | --- | --- |
| **M1.1** | Documentação permanente (`ARCHITECTURE.md`, `ENGINE_RULES.md`, `DATA_CONTRACTS.md`, `ROADMAP.md`, `KNOWN_ISSUES.md`, `AGENT_CONTEXT.md`), alinhamento de `README.md`/`AGENT_INSTRUCTIONS.md`/`DECISIONS.md` e Contrato de Autoridade da Simulação | **EM REVISÃO (este commit)** | Zero contradições entre docs; revisão humana aprovada antes de M1.2 |
| **M1.2** | 6 JSON Schemas versionados em `contracts/schemas/`, exemplos válidos/inválidos, validador automático e validação real de `Test_Grounds.cuanda.json` | **A aguardar revisão de M1.1** | 100% dos dados existentes validados contra schemas; testes positivos e negativos a passar |
| **M1.3** | Core Services C++20 (`EntityRegistry` com IDs estáveis, `EventBus`, `SimulationClock`, `Logger`), remoção do ciclo `ecs ↔ scene_io` e endurecimento HTTP (`CORS`, limites de payload) | **Bloqueado até aprovação de M1.2** | Headers públicos preservados, 28 testes antigos + testes novos a passar, 0 regressões |
| **M1.4** | Engine Agent Interface (EAI): endpoints protegidos para inspecionar entidades, eventos, contactos físicos, decisões de NPCs e reproduzir cenários | **Bloqueado até integração de M1.3** | IA consulta estado real e reproduz cenários verificáveis sem dados inventados |

---

## Marcos Seguintes (NÃO INICIAR antes de M1 validado)

- **M2 — Física Unificada, Interação Centralizada, Smart Objects e Inventário:** eliminar o *split-brain* C++/JS (C++20 autoridade única), separar `InteractionSystem` de `physics.cpp`, implementar `SmartObjects` com reservas atómicas (`FREE/RESERVED/OCCUPIED/DISABLED`), inventário transacional (`INV-001`, `INV-002`), corrigir `ramp_dir != 0` visual, `rotation_y` em colisores e loader de texturas `.glb`/`.png` dos props do `Nsambo`.
- **M3 — Primeiro NPC com Utility AI Completa:** Perceção + Utility AI (`U(a) = w_n N + w_p P + w_c C`) + FSM explicável + recuperação de bloqueios (*stuck recovery*) + rotina completa com cadeira e rádio.
- **M4 — Pequena População (6–10 NPCs):** *avoidance* robusto, reservas sem conflitos, necessidades, horários e testes de stress simultâneos.
- **M5 — Vida Social e Economia:** memórias categorizadas com expiração, relações, conversas, fofocas, comércio e trabalho integrados à Rust ABI.
- **M6 — Persistência e Otimização:** Save/Load atómico versionado (`SAV-001`), migrações, simulação à distância e baseline de desempenho.

---

## Fase 1 do Mundo (`Cuanda_Main` — 60 km²) — EM PAUSA

- **Bloqueadores explícitos:**
  1. Conclusão e validação de **M1** (infraestrutura de contratos e entidades estáveis).
  2. Confirmação humana da decisão pendente **`DEC-PEND-001`** em `docs/decisions/DECISIONS.md` (se os 60 km² são apenas terra firme ou incluem a área costeira/oceânica).
