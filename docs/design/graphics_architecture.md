# Arquitetura Gráfica e Avaliação de APIs — Cúanda Engine v0.3

**Data:** 2026-11-28  
**Escopo:** Análise das APIs gráficas (Vulkan, DirectX, WebGL2) em respeito à arquitetura atual da Cúanda Engine (núcleo nativo C++20 + Rust ABI + visualização em tempo real), e definição do estilo **PSX Modernizado Coerente**.

---

## 1. Diagnóstico do Sistema Gráfico Anterior (v0.2)

Antes de alterar o renderer, analisámos o `engine/viewer/renderer.js` da v0.2 e identificámos três causas raiz dos problemas visuais reportados:

1. **Projeção UV em espaço do mundo (`v_world_pos`):**
   - Causava desalinhamento da faixa amarela tracejada da estrada (`asphalt`), tijolos cortados a meio nas arestas dos muros e *texture swimming* (textura a "escorregar") quando a porta rodava na dobradiça.
2. **Vertex snapping em clip-space (`260 × 160`) sobre polígonos grandes não subdivididos:**
   - Em quads de 40 m (chão) ou 36 m (estrada), o arredondamento bruto dos vértices em clip-space gerava distorções severas de perspetiva e sensação de "parede/chão a dobrar".
3. **Falta de filtragem anisotrópica e sombras 1024×1024:**
   - Em ângulos rasantes no asfalto e betão, causava *aliasing* e cintilação (*shimmering*).

---

## 2. Avaliação Técnica de APIs Gráficas (Vulkan vs DirectX vs WebGL2)

| Critério | DirectX 11 / 12 | Vulkan (ou `wgpu`) | WebGL2 (OpenGL ES 3.0) |
| --- | --- | --- | --- |
| **Compatibilidade multiplataforma** | Apenas Windows | Windows, Linux, Android (macOS via MoltenVK) | Universal (Windows via ANGLE/D3D11, Linux via OpenGL/Vulkan, macOS via Metal) |
| **Funciona no Live Preview / Browser** | Não | Não (requer WebGPU/WASM) | **Sim, nativamente com aceleração de GPU do utilizador** |
| **Funciona no sandbox Linux headless** | Não | Não (sem drivers Vulkan/GPU no sandbox) | Servidor C++20 serve o cliente; software rasterizer C++20 valida headless |
| **Complexidade de manutenção na Fase 0/Lab** | Alta | Muito alta (pipelines, swapchains, sync explícito) | **Baixa/Média, iteração rápida** |
| **Qualidade para estética PSX Modernizado** | Excelente (subutilizada) | Excelente para mundo 60 km² nativo futuro | **Excelente** (2048×2048 PCF, anisotrópico 8×, dithering Bayer 4×4, instancing) |

### Decisão Arquitetural Recomendada

- **Frontend ativo atual (Fase 0 / Test Grounds / Live Preview): MANTER e EVOLUIR WebGL2.**
  - O núcleo da simulação, carregamento `.glb`, auditoria de cena (`SceneAuditor`), *baking* de texturas (`TextureBaker`) e IA/NavGrid continuam 100% em **C++20 + Rust ABI**, totalmente desacoplados da API gráfica.
  - No browser do criador, o WebGL2 executa sobre GPU real (Direct3D via ANGLE no Windows, Metal no macOS, OpenGL/Vulkan no Linux), permitindo testar o jogo imediatamente sem compilações externas pesadas.
- **Backend nativo desktop futuro (Fase de Produção do mapa 60 km² `Cuanda_Main`):**
  - **Vulkan** (ou `wgpu-native` em Rust sobre Vulkan/DX12/Metal) é o candidato ideal para o executável nativo de alto desempenho quando o projeto avançar para o streaming dos 60 km² com milhares de draw calls.
  - **DirectX exclusivo** é descartado como backend único por restringir a portabilidade Linux/macOS/Web.

---

## 3. Melhorias Gráficas Implementadas na v0.3 (PSX Modernizado Coerente)

1. **UVs alinhadas em espaço local do objeto (`u_uv_mode`):**
   - `mode 0` (arquitetura e móveis): projeção métrica local por face (`lp.x/y/z`) — tijolos e tábuas alinham-se nos cantos e a porta/tampa do baú mantêm a textura fixa durante a rotação (**0 texture swimming**).
   - `mode 1` (malhas `.glb`): utiliza `TEXCOORD_0` original dos modelos (cubo 1 m e 4 props PSX do repositório Nsambo).
   - `mode 2` (estrada `asphalt`): mapeia a linha central tracejada exatamente em `v = 0.5` do eixo local da via (**alinhamento perfeito**).
2. **Estética PSX Modernizado sem distorções grotescas (`[P]`):**
   - Substituído o *clip-space vertex snapping* destrutivo por **dithering ordenado Bayer 4×4** + quantização suave a 32 níveis por canal + neblina atmosférica quente de Cúanda + texturas 128×128 (`NEAREST` magnification + mipmaps + **filtragem anisotrópica até 8×**).
3. **Sombras melhoradas:**
   - Shadow Map direcional elevado de `1024×1024` para **`2048×2048`** com filtro **PCF 3×3 (9 amostras)** e *slope-scaled bias* suave, cobrindo mobiliário doméstico e NPCs articulados.
4. **Mobiliário composto e NPCs articulados:**
   - Mesas, cadeiras, cama, baú com tampa articulada, rádio com LED/antena e 3 NPCs com cabeça, tronco, braços e pernas animados substituem blocos maciços simples.
