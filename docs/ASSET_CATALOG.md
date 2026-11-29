# Catálogo de Assets — Cúanda

Este ficheiro é o registo oficial de todos os assets do projeto **Cúanda** (modelos 3D, texturas, materiais, decals e áudio).

**Regra obrigatória antes de criar qualquer asset novo:**
1. Verificar este catálogo para evitar duplicação.
2. Verificar o **Repositório Externo Oficial de Assets do Criador** (`edmundo738/Nsambo` · branch `arena/caa2461b-nsambo` · pasta `game-assets/`), pois o criador guarda e continua a adicionar recursos importantes lá:
   - **URL:** `https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets`
   - **Comando rápido:** `./scripts/tools/fetch_nsambo_assets.sh --list`
3. Validar licença, proveniência, escala (metros, Y-up) e desempenho antes de integrar.

---

## 1. Assets integrados em Cúanda

| Asset | Tipo | Resolução / Especificação | Origem | Ficheiro no projeto | Estado |
| --- | --- | --- | --- | --- | --- |
| `reference_cube_1m` | Modelo 3D (`.glb`) | 1m × 1m × 1m, 12 tris, textura 64×64 embutida | Gerado pelo agente (Fase 0) | `tests/phase0_smoke/reference_cube_1m.glb` | Validado no loader C++20 e WebGL2 |
| `FlashLight_Set_5_1` | Modelo 3D PSX (`.glb` + `.png`) | 464 verts, 390 tris, auto-grounded `minY -> 0` | **Reutilizado de `Nsambo/game-assets`** (`FLAHLIGHT PACK 1 OF 6 BY RETROS.zip`) | `assets/props/nsambo/FlashLight_Set_5_1.glb` | Validado (`--inspect-glb`, `SceneAuditor`, WebGL2) |
| `psx_cassette_tape` | Modelo 3D PSX (`.glb`) | 220 verts, 118 tris, `0.10 × 0.012 × 0.064 m` | **Reutilizado de `Nsambo/game-assets`** (`psx-keys-puzzle-items-free-sampler...zip`) | `assets/props/nsambo/psx_cassette_tape.glb` | Validado (`--inspect-glb`, `SceneAuditor`, WebGL2) |
| `psx_house_key` | Modelo 3D PSX (`.glb`) | 72 verts, 60 tris, `0.088 × 0.002 × 0.024 m` | **Reutilizado de `Nsambo/game-assets`** (`psx-keys-puzzle-items-free-sampler...zip`) | `assets/props/nsambo/psx_house_key.glb` | Validado (`--inspect-glb`, `SceneAuditor`, WebGL2) |
| `psx_torn_note_page` | Modelo 3D PSX (`.glb`) | 30 verts, 32 tris, `0.15 × 0.006 × 0.21 m` | **Reutilizado de `Nsambo/game-assets`** (`psx-keys-puzzle-items-free-sampler...zip`) | `assets/props/nsambo/psx_torn_note_page.glb` | Validado (`--inspect-glb`, `SceneAuditor`, WebGL2) |
| `asphalt` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/asphalt.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `concrete` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/concrete.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `terracotta` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/terracotta.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `wood` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/wood.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `wood_light` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/wood_light.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `sandstone` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/sandstone.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `plaster` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/plaster.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `fabric` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado (tecido azul) | `TextureBaker` C++20 (determinístico) | `/api/tex/fabric.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `metal_dark` | Textura seamless (`.bmp`) | 128 × 128 PSX modernizado (metal escovado) | `TextureBaker` C++20 (determinístico) | `/api/tex/metal_dark.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |
| `glb_checker` | Textura referência (`.bmp`) | 128 × 128 PSX modernizado | `TextureBaker` C++20 (determinístico) | `/api/tex/glb_checker.bmp` (`texture_baker.cpp`) | Inspecionada visualmente (`textures_preview.png`) |

---

## 2. Inventário disponível no Repositório Externo (`edmundo738/Nsambo/game-assets`)

*Sincronizado em 2026-11-28 via `gh api` (branch `arena/caa2461b-nsambo`). Sempre reconsultar com `./scripts/tools/fetch_nsambo_assets.sh --list` antes de produzir assets novos.*

| Ficheiro / Pasta em `Nsambo/game-assets` | Tipo | Tamanho | Notas de uso / Licença | Estado em Cúanda |
| --- | --- | --- | --- | --- |
| `FLAHLIGHT PACK 1 OF 6 BY RETROS.zip` | Pack 3D PSX (lanternas) | 2,49 MB | Props de exploração / horror psicológico | Disponível no Nsambo (por avaliar) |
| `FLASHLIGHT PACK 2 OF 6 BY RETROS.zip` | Pack 3D PSX (lanternas) | 1,59 MB | Props de exploração / horror psicológico | Disponível no Nsambo (por avaliar) |
| `PSX MED PACK by RETRO ASSETS LIBRARY_V1.zip` | Pack 3D PSX (itens médicos) | 6,10 MB | Props / necessidades / saúde | Disponível no Nsambo (por avaliar) |
| `psx-keys-puzzle-items-free-sampler-psx-keys-puzzle-items-free-sampler.zip` | Pack 3D PSX (chaves/itens) | 11,66 MB | Props / exploração / portas | Disponível no Nsambo (por avaliar) |
| `psx-tools-melee-free-sampler-psx-tools-melee-free-sampler.zip` | Pack 3D PSX (ferramentas) | 11,48 MB | Trabalho / props | Disponível no Nsambo (por avaliar) |
| `objects/psx-first-person-arms-free-game-assets.zip` | Modelo 3D PSX (braços FP) | 4,01 MB | Referência / jogador primeira pessoa | Disponível no Nsambo (por avaliar) |
| `uno-com-escada-main.zip` | Modelo 3D (veículo) | 2,70 MB | Candidato a veículo urbano / trabalho (Fase 2/5) | Disponível no Nsambo (por avaliar) |
| `gba.zip` | Modelo 3D (prop) | 1,05 MB | Prop portátil / interiores | Disponível no Nsambo (por avaliar) |
| `white_mesh.glb` | Modelo 3D (`.glb`) | 3,90 MB | Inspecionar geometria e propósito antes de usar | Disponível no Nsambo (por inspecionar) |
| `white_mesh (6).glb` | Modelo 3D (`.glb`) | 1,41 MB | Inspecionar geometria e propósito antes de usar | Disponível no Nsambo (por inspecionar) |
| `Misc. OST.zip` | Áudio (`.zip`) | 24,80 MB | ⚠️ README do Nsambo assinala proveniência desconhecida nas faixas — **NÃO integrar** sem verificação de direitos | Bloqueado até confirmação de licença |
| `textures/` | Pasta de texturas | — | Vazia em 2026-11-28 (reconsultar periodicamente) | Monitorizar |
| `decals/` | Pasta de decals | — | Vazia em 2026-11-28 (reconsultar periodicamente) | Monitorizar |
| `ost/` | Pasta de áudio | — | Vazia em 2026-11-28 (reconsultar periodicamente) | Monitorizar |

---

## 3. Assets planeados (Fases futuras — criar apenas quando necessários)

| Asset | Tipo | Resolução alvo | Fase prevista | Estado |
| --- | --- | --- | --- | --- |
| `asphalt_clean` | Textura PBR seamless | 512×512 ou 1024×1024 | Fase 3 | Por criar |
| `asphalt_cracked` | Textura PBR seamless | 512×512 ou 1024×1024 | Fase 3 | Por criar |
| `concrete_wall_01` | Textura PBR seamless | 512×512 ou 1024×1024 | Fase 4 | Por criar |
| `coastal_sand_01` | Textura PBR seamless | 512×512 ou 1024×1024 | Fase 1/5 | Por criar |
| `coastal_rock_01` | Modelo 3D (`.glb`) | Low-poly PSX | Fase 5 | Por criar |
| `wooden_door_01` | Modelo 3D (`.glb`) | Low-poly PSX | Fase 2/4 | Por criar |
| `angolan_road_sign_01` | Modelo 3D (`.glb`) | Low-poly PSX | Fase 3 | Por criar |
