# AGENT_CONTEXT.md — Guia Operacional para Agentes de IA

> Leia este ficheiro **primeiro** antes de modificar qualquer linha de código no repositório `edmundo738/cuanda`.

---

## 1. O que é este Projeto (em 30 segundos)

- **Jogo:** **Cúanda** — sandbox 3D de mundo aberto artesanal (60 km², inspirado em Luanda, Angola) em estilo **PSX Modernizado**, com foco em simulação autónoma de habitantes (*Mundo Vivo*).
- **Motor Principal:** **Cúanda Engine** (`engine/cpp/` em C++20 como autoridade da simulação + `engine/rust/cuanda_gameplay/` via C ABI + `engine/viewer/` WebGL2 para visualização/input/predição controlada). **Godot 4** e **Blender** são apenas ferramentas auxiliares.
- **Dois Mapas Independentes (`DEC-001`):**
  1. `Cuanda Test Grounds` (`world/test_world/Test_Grounds.cuanda.json`): laboratório permanente ativo.
  2. `Cuanda_Main` (60 km²): **EM PAUSA** até conclusão de M1 e decisão humana `DEC-PEND-001`.
- **Repositório Externo Oficial de Assets do Criador:** `https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets`. Consultar sempre via `./scripts/tools/fetch_nsambo_assets.sh --list` e `docs/ASSET_CATALOG.md` antes de criar assets do zero.

---

## 2. Documentos de Referência Obrigatórios

| Ficheiro | Quando consultar |
| --- | --- |
| `ARCHITECTURE.md` | Arquitetura real vs alvo, mapa de ficheiros, contrato de autoridade C++20 ↔ Browser e segurança HTTP |
| `ENGINE_RULES.md` | Os 10 princípios invioláveis, regras de dependências e checklist por commit |
| `DATA_CONTRACTS.md` | Contratos atuais e especificação dos JSON Schemas (M1.2) |
| `ROADMAP.md` | Marco atual (M1) e portões de aprovação obrigatórios |
| `KNOWN_ISSUES.md` | Lista real de bugs abertos (`BUG-001..009`) e limitações do sandbox |
| `docs/decisions/DECISIONS.md` | Decisões aprovadas (`DEC-001..008`) e pendentes (`DEC-PEND-001`) |
| `docs/ASSET_CATALOG.md` | Inventário de assets integrados e disponíveis no repositório `Nsambo` |

---

## 3. Comandos de Compilação, Testes e Diagnóstico

```bash
# 1. Compilar núcleo C++20 + servidor + suite de testes (exigir 0 avisos)
make -C engine all

# 2. Executar todos os testes automatizados C++20 (atualmente 28/28)
./build/cuanda_tests

# 3. Auditar geometria, grounding, sobreposições e GLBs da cena
./build/cuanda_engine --audit

# 4. Benchmark headless de física (600 ticks @ 120 Hz)
./build/cuanda_engine --self-test

# 5. Validar sintaxe do cliente WebGL2
node --check engine/viewer/renderer.js

# 6. Gerar folha diagnóstica 4-vistas (Hero, Topo, Lateral, Olho do Jogador) e converter para PNG
./build/cuanda_engine --inspect-sheet
/opt/cuanda-venv/bin/python -c "from PIL import Image; Image.open('tests/engine/inspect_sheet.ppm').save('tests/engine/inspect_sheet.png')"
rm -f tests/engine/inspect_sheet.ppm
# OBRIGATÓRIO: abrir tests/engine/inspect_sheet.png com read_file e inspecionar visualmente!

# 7. Inspecionar um .glb (vértices, triângulos, AABB, minY)
./build/cuanda_engine --inspect-glb assets/props/nsambo/FlashLight_Set_5_1.glb

# 8. Listar assets disponíveis no Nsambo
./scripts/tools/fetch_nsambo_assets.sh --list

# 9. Iniciar servidor Live Preview (via start_process, nunca em bash!)
./build/cuanda_engine --serve --host 0.0.0.0 --port 8080 --root /home/user/cuanda
```

---

## 4. Regras de Ouro para Não se Autoenganar

1. **Nunca afirmar que algo funciona no browser sem verificar o que foi realmente testado:** este sandbox não possui GPU nem Chromium/Playwright. Valide shaders GLSL ES 3.00 contra regras estritas (ex.: `precision highp sampler2DShadow;`), verifique endpoints HTTP ao vivo com Python/curl, inspecione `inspect_sheet.png` e `textures_preview.png` via `read_file`, e declare honestamente o que depende de avaliação humana no browser.
2. **Não invente capacidades:** se um sistema ainda não existe em código (ex.: `EntityRegistry`, `EventBus`, `Inventory`, `Save/Load`), marque-o explicitamente como **[PLANEADO — NÃO IMPLEMENTADO]**.
3. **Respeite os portões de marco (`M1.1 -> M1.2 -> M1.3 -> M1.4 -> M2...`):** entregue cada subfase em commits pequenos e reversíveis, sem misturar alterações simultâneas em física, NPCs, renderer e entidades.
4. **Preserve sempre a branch ativa da sessão** e nunca modifique os assets originais do repositório `Nsambo`.
