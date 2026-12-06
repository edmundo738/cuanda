# ENGINE_RULES.md — Constituição Técnica da Cúanda Engine

Estas regras aplicam-se a **todos os agentes de IA e contribuidores**. Nenhuma funcionalidade nova pode violar estas diretrizes.

---

## 1. Os 10 Princípios Invioláveis

1. **Isolamento de estado interno:** nenhum sistema pode modificar diretamente os dados internos de outro sistema. Toda a alteração passa por uma interface pública com resultado explícito.
2. **Identidade única e estável:** cada entidade tem um `entity_id` estável que nunca muda ao mover-se ou ao reordenar ficheiros de cena. Nunca confundir `entity_id`, `item_definition_id` e `item_instance_id`.
3. **Separação persistente vs transiente:** dados persistentes (identidade, inventário, estado de portas, memórias importantes, relações) devem estar separados de dados temporários de execução (velocidade instantânea, cache de caminho A\*, interpolação de câmara).
4. **Regras de interação centralizadas:** interações não pertencem à física nem ao renderer; passam por um serviço de interação centralizado e contratos de `SmartObject`.
5. **IA explicável e reproduzível:** toda a decisão de um NPC deve ser inspecionável (necessidades, pesos, contexto, objetivo escolhido, motivo de interrupção).
6. **Autoridade física:** o sistema de física é a única autoridade sobre posições físicas e colisões. A IA solicita intenções de movimento/navegação; não teletransporta agentes através de paredes.
7. **Gráficos não controlam lógica:** o backend WebGL2 (ou futuro Vulkan) e a camada estética PSX/Retro apenas apresentam o estado da simulação.
8. **Sem testes, não está concluído:** nenhuma funcionalidade é considerada concluída sem compilação limpa, testes automatizados relevantes, auditoria da cena e verificação real do comportamento.
9. **Contratos versionados entre linguagens:** toda a fronteira C++20 ↔ Rust (FFI), C++20 ↔ JSON (cenas/saves) e C++20 ↔ JS/WebGL2 (HTTP/JSON) exige contrato documentado e `schema_version`.
10. **Diagnosticar antes de corrigir:** antes de alterar qualquer sistema, inspecionar o código existente e usar as ferramentas de diagnóstico da engine (`--audit`, `--inspect-sheet`, `--inspect-glb`, `cuanda_tests` e futuros endpoints EAI).

---

## 2. Direção Permitida de Dependências

As dependências fluem apenas de cima para baixo (proibido criar ciclos):

```text
Agent Tooling / EAI
   └── Game Runtime (Player, NPC AI, Social, Economy, Interactions, Inventory, SmartObjects)
          └── Core Services (Physics, Navigation, EntityRegistry, EventBus, Clock, Persistence, Logger)
                 └── Contracts & Schemas (JSON Schemas, C ABI cuanda_ffi.h, Math)
```

Regras práticas:
- `ecs` / `EntityRegistry` **não pode** depender de `scene_io` (corrigir dívida `BUG-007`).
- `physics` **não pode** conter lógica de negócio de móveis, economia ou inventário.
- `npc` **não pode** depender de `PlayerState` completo — apenas de contratos de perceção/transform.
- `viewer` (JS/WebGL2) **não pode** manter uma segunda simulação independente (corrigir dívida `BUG-001`).

---

## 3. Regras de Qualidade de Código e Anti-Autoengano

| Situação | Regra Obrigatória |
| --- | --- |
| Código duplicado | Reutilizar serviços existentes; nunca copiar lógica de simulação entre C++ e JS. |
| Resultados de erros | Devolver códigos explícitos (`SUCCESS`, `INVENTORY_FULL`, `SLOT_OCCUPIED`, `INVALID_ENTITY`, etc.) — nunca apenas `bool false` silencioso. |
| Assets novos | Consultar sempre `docs/ASSET_CATALOG.md` e `https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets` antes de criar do zero. Nunca modificar os originais nem integrar material sem licença clara (`Misc. OST.zip` bloqueado). |
| Mundo definitivo (`Cuanda_Main`) | **Construção 100% artesanal/manual.** Proibida geração procedural do mapa geográfico. Bloqueado até confirmação de `DEC-PEND-001` e conclusão de M1. |
| Testes | Nunca eliminar testes nem adulterar resultados esperados para forçar passagem. |
| Relatórios de estado | Distinguir sempre: **Testado e Aprovado**, **Testado com Limitações**, **Não Testado**, **Falhou** e **Necessita Avaliação Humana**. Nunca afirmar "funciona no browser" sem verificação real. |
| Commits | Commits pequenos, temáticos e reversíveis; nunca alterar simultaneamente física, NPCs, renderer e entidades num único commit massivo. |
| Branch | Trabalhar sempre na branch ativa da sessão; não criar nem mudar de branch sem autorização. |

---

## 4. Checklist Obrigatória por Commit

Antes de finalizar qualquer commit de código:
1. `make -C engine all` (0 erros, 0 avisos com `-Wall -Wextra -Wpedantic`).
2. `./build/cuanda_tests` (100% dos testes existentes + novos testes a passar).
3. `./build/cuanda_engine --audit` (`passed: true`, 0 erros).
4. `node --check engine/viewer/renderer.js` (0 erros de sintaxe).
5. Quando houver alterações visuais ou de cena: `./build/cuanda_engine --inspect-sheet`, converter para PNG e **inspecionar visualmente** com `read_file`.
6. Verificar o Live Preview HTTP (`0.0.0.0:8080`) e confirmar que não houve regressão.
7. Atualizar documentação pertinente (`CHANGELOG.md`, `KNOWN_ISSUES.md`, `ROADMAP.md`).
