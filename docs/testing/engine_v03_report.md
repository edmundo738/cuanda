# Relatório de Testes — Cúanda Engine v0.3

**Data:** 2026-11-28  
**Branch:** `arena/7b5d2567-cuanda`  
**Alvo:** `Cuanda Test Grounds` (Laboratório Permanente de Testes — Fase 0 v0.3)

---

## 1. Resumo de Validação Automatizada

| Teste / Ferramenta | Resultado | Métricas / Evidências |
| --- | --- | --- |
| Compilação C++20 (`make -C engine all`, `-Wall -Wextra -Wpedantic`) | **Testado e Aprovado** | 0 erros, 0 avisos |
| Suite de Testes C++20 (`./build/cuanda_tests`) | **Testado e Aprovado** | **28 / 28 PASSOU (0 FALHOU)** |
| Auditoria Geométrica (`./build/cuanda_engine --audit`) | **Testado e Aprovado** | `PASS` — 35 entidades, 5 malhas GLB, 968 triângulos, **0 erros, 0 avisos** |
| Benchmark Física 120 Hz (`./build/cuanda_engine --self-test`) | **Testado e Aprovado** | 600 ticks em `0,191 ms` (`0,32 µs/tick`) |
| Folha Diagnóstica 4-Vistas (`tests/engine/inspect_sheet.png`) | **Testado e Aprovado** | 960×540 em `12,89 ms`, inspecionada visualmente via `read_file` |
| 10 Texturas C++20 (`tests/engine/textures_preview.png`) | **Testado e Aprovado** | Todas as 10 texturas 128×128 BMP verificadas visualmente |
| Servidor HTTP Live (`0.0.0.0:8080`) | **Testado e Aprovado** | `/`, `/renderer.js`, `/api/scene`, `/api/audit`, `/api/sync`, 10× `/api/tex/*.bmp` -> HTTP 200 |
| Sintaxe WebGL2 Client (`node --check engine/viewer/renderer.js`) | **Testado e Aprovado** | 0 erros de sintaxe |

---

## 2. Testes de Estresse da Física e Colisões (6 Cenários Obrigatórios)

| Cenário | Causa Raiz na v0.2 | Correção na v0.3 | Estado |
| --- | --- | --- | --- |
| **A. Salto colado à parede** | `aabbIntersects` inclusivo (`<=`) sem skin width + sweep vertical com raio completo fazia a parede lateral acionar colisão de teto/chão (`y = wall.y - H`) | Intervalo aberto estrito (`<`/`>`), *skin width* `2 mm` e sweep vertical com *inset* `8 mm` (`vr = R - 0.008`) | **Testado e Aprovado** (`max_y > 1.05m`, 0 teleportes) |
| **B. Salto em cantos de blocos (90°)** | Rejeição total de delta horizontal + contacto simultâneo em X e Z prendia o jogador no canto | Clamping exato à face de contacto + depenetração MTV em 2 passagens | **Testado e Aprovado** (`max_y > 1.05m`, sem snag) |
| **C. Colisão com obstáculo + deslize** | Perda de velocidade tangencial em aproximação diagonal | Resolução independente eixo-a-eixo preservando componente paralela | **Testado e Aprovado** (deslize limpo sem penetração) |
| **D. Rampa inclinada (`Ramp_Slope_01`)** | Inexistência de solver de plano inclinado + puxão vertical na transição para o patamar superior | Solver contínuo `ramp_height_at` avaliado na pegada do jogador + prioridade a pisos sólidos superiores (`Elevated_Deck`) | **Testado e Aprovado** (`0` empurrões para baixo até `1,25 m`) |
| **E. Escada em degraus (`Stair_Step_1..5`)** | Acúmulo negativo de `stepSmooth` em degraus curtos | Subida limpa com `stepSmooth` limitado a `[-0.26, 0.0]` e transição contínua para `Elevated_Deck` | **Testado e Aprovado** (`0` quedas até `1,25 m`) |
| **F. Contacto simultâneo com múltiplos objetos** | Contacto entre dois sólidos adjacentes (ex.: mesa + cadeira) podia oscilar | Depenetração horizontal MTV em 2 passagens | **Testado e Aprovado** (estável e livre) |

---

## 3. Objetos Domésticos, Props Nsambo e NPCs Inteligentes

- **Objetos Domésticos Interativos (Testados e Aprovados em C++20 + integrados no WebGL2):**
  - `Table_01`, `Table_02` (mobiliário composto com tampo, travessa e 4 pernas).
  - `Chair_01`, `Chair_02` (`[E]` senta com transição suave da câmara para `1,18 m` e levanta sem *clipping*).
  - `Bed_01` (`[E]` deita com câmara a `0,90 m`, recupera Energia via `/api/sync`, levanta com `[E]`/`Espaço`/`WASD`).
  - `Chest_01` (`[E]` abre/fecha tampa articulada em rotação suave e atribui `+1 500 Kz` na primeira abertura).
  - `Radio_01` (`[E]` liga/desliga LED verde + áudio lo-fi espacial sintetizado via Web Audio API).
- **Props PSX reutilizados de `edmundo738/Nsambo/game-assets` (Validados via `--inspect-glb` e `SceneAuditor`):**
  - `FlashLight_Set_5_1.glb` (390 tris, auto-alinhado no eixo Y), `psx_cassette_tape.glb` (118 tris), `psx_house_key.glb` (60 tris), `psx_torn_note_page.glb` (32 tris).
- **NPCs Inteligentes (`Mateus`, `Ana`, `Kito`):**
  - **Testado e Aprovado (C++20):** inicialização de 3 agentes, pathfinding A* em grelha `0,5 m` (`NavGrid2D`) desviando de `Table_01` e muros, movimento autónomo dentro dos limites, reação à presença do jogador.
  - **Integrado no WebGL2:** modelos 3D articulados (cabeça, tronco, braços e pernas com balanço proporcional à velocidade e postura sentada), uso de cadeiras/rádio, socialização entre NPCs e conversa com o jogador (`[E]`).

---

## 4. Limitações Conhecidas e Itens que Necessitam Avaliação Humana

- **Testado com limitações:**
  - `engine/rust/cuanda_gameplay/` não pôde ser compilado diretamente no sandbox por ausência de `rustc`/`cargo` (mantido 100% compatível via fallback C ABI C++20).
  - O renderer WebGL2 (sombras `2048×2048`, filtro anisotrópico, áudio Web Audio do rádio, fluidez tátil dos controlos e aspeto visual PSX modernizado) foi validado em sintaxe, protocolo HTTP e rasterizador C++20 4-vistas, mas **requer avaliação humana direta no Live Preview do navegador** porque o sandbox headless não possui GPU/browser interativo.
- **Necessita Avaliação Humana:**
  - Sensação subjetiva dos controlos em parede/cantos/rampa/escadas no Live Preview.
  - Aprovação estética do novo modo PSX Modernizado (sem distorção de vértices grandes) e do áudio espacial do rádio.
  - Decisão pendente `DEC-PEND-001` antes de iniciar a planta-mestra do mapa principal de 60 km² (`Cuanda_Main`).
