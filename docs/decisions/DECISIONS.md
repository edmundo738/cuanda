# Registo de Decisões — Cúanda

## Decisões Aprovadas pelo Criador

| ID | Data | Decisão | Impacto |
| --- | --- | --- | --- |
| `DEC-001` | 2026-11-28 | **Arquitetura de dois mapas independentes:** `Cuanda_Main` (mundo definitivo de 60 km² que nasce inteiro na sua forma geográfica a partir de uma planta-mestra única) e `Cuanda Test Grounds` (laboratório permanente de testes de mecânicas). | Sistemas são desenvolvidos em `systems/`, validados no laboratório e integrados no mundo principal sem duplicação nem redesenho da geografia. |
| `DEC-002` | 2026-11-28 | **Construção 100% artesanal/manual** do mundo definitivo (proibida geração procedural do mapa geográfico). | Todo o terreno, costa, bairros, estradas e edifícios seguem a planta-mestra editada manualmente. |
| `DEC-003` | 2026-11-28 | **Repositório externo oficial de assets do criador:** `https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets`. | Consultar sempre antes de criar novos assets; manter inventário atualizado em `docs/ASSET_CATALOG.md`. |
| `DEC-004` | 2026-11-28 | **Renderer inicial `gl_compatibility` (Compatibility)** em Godot 4 (`4.7.2-stable`), seguindo a política de compatibilidade com hardware modesto/antigo. | Máxima compatibilidade (OpenGL 3.3 / ANGLE em Windows) e alinhamento com estética PSX/PS1 modernizada. |
| `DEC-005` | 2026-11-28 | **Cúanda Engine própria em C++20 + Rust (via C ABI `cuanda_ffi.h`) + Viewport WebGL2 PSX-modernizado.** | Permite compilar, testar e jogar o projeto diretamente no ambiente de desenvolvimento e manter portabilidade nativa C++/Rust. |
| `DEC-006` | 2026-11-28 | **Hierarquia oficial de motor e autoridade da simulação:** C++20 é o motor principal e autoridade única da simulação; JS/WebGL2 é camada de apresentação, input e predição visual controlada; Rust fornece módulos de gameplay via C ABI; Godot 4 e Blender são apenas ferramentas auxiliares (nunca segundo motor concorrente). | Elimina a contradição documental Godot vs Cúanda Engine e define a migração para encerrar o *split-brain* C++/JS (`BUG-001`) em M1.3 → M2. |
| `DEC-007` | 2026-11-28 | **Estética PSX/Retro como camada de apresentação configurável (*Visual Style Layer*), não como backend gráfico.** | Permite evoluir/trocar estética ou backend (WebGL2 hoje, Vulkan/`wgpu` no futuro) sem alterar física, navegação ou lógica dos NPCs. |
| `DEC-008` | 2026-11-28 | **Aprovação de M0 e execução faseada e condicionada de M1 (`M1.1 -> M1.2 -> M1.3 -> M1.4`) + endurecimento de segurança HTTP.** | Nenhuma nova mecânica massiva ou construção dos 60 km² avança antes da fundação de contratos validados, IDs estáveis, Event Bus, EAI e revisão por subfase. |

---

## Decisões Pendentes (Aguardam Confirmação do Criador)

### `DEC-PEND-001` — Definição exata da área de 60 km² (Bloqueia início da Fase 1)

- **Questão:** Os **60 km²** do mapa principal (`Cuanda_Main`) representam:
  - **Opção A:** Apenas a área de **terra firme** (com oceano adicional envolvente para além dos 60 km², ex.: massa terrestre de 60 km² dentro de um plano oceânico mais amplo).
  - **Opção B:** A **área total do retângulo do mapa** (ex.: 10 km × 6 km = 60 km²), incluindo terra firme, baía, lagoa, canais e faixa oceânica costeira.
- **Estado:** A aguardar decisão do criador antes de desenhar a planta-mestra da Fase 1.
