# Migração WebGPU: prévia experimental

O jogo principal permanece em WebGL2. `/?renderer=webgpu` abre a prévia
Three.js r187 com WebGPU quando disponível e fallback WebGL2 caso contrário.
`/?renderer=webgpu&requireWebGPU=1` exige WebGPU e falha explicitamente se o
backend selecionado for WebGL2; `/?renderer=webgpu&forceWebGL=1` força o fallback. A prévia requer contexto
seguro para WebGPU (HTTPS ou localhost) e informa se o dispositivo for perdido.

## Implementado

- Reutilização da composição da cena base, geradores da casa, instalação e
  Sokoban e passagem de coerência; caixas instanciadas, rampas, vidros, móveis,
  folhas de portas, portão de garagem vertical, malhas base e GLBs estáticos.
- Texturas do projeto e materiais Three.js preliminares; o painel conta recursos
  ainda omitidos. Iluminação e mapeamento de UV não são equivalentes ao WebGL2.
- Os três NPCs base são espelhados em leitura: Ana usa o GLB/rig Cúanda de
  19 ossos, clips reais e IK dos pés com sondas da cena; Mateus e Kito usam
  as malhas procedurais originais, paletas, o pack de animação real de 12 ossos
  e skinning no renderer Three.js. As poses e posições seguem snapshots; ainda
  não usam a predição contínua de NPCs do jogo principal, pelo que podem saltar
  entre snapshots. Os objetos base com visual Three.js também seguem snapshots,
  com checagem de identidade, tick e época; mudança de época suspende o espelho.
- **Jogar localmente** ativa uma personagem separada do NPC: WASD/setas para
  mover, Shift para correr, Espaço para saltar/escalar, C para largar uma borda,
  E para portas próximas, V para alternar primeira/terceira pessoa, roda para
  zoom e arrastar para orientar a câmara. A personagem usa o GLB, clips, IK e câmara do jogo.
  O núcleo local de movimento e colisão foi extraído de `renderer.js` e é
  compartilhado pelos dois visualizadores: não é a física autoritativa C++.
  Inclui gravidade, escadas baixas, rampas, paredes, salto e a máquina de
  parkour existente e a separação local do jogador contra os três NPCs base nas
  últimas posições reportadas. Os NPCs não reagem ao jogador local. Fechar uma
  porta é recusado se obstruir o jogador; outras regras ainda faltam.
- O jogo local não envia inputs nem interações ao servidor. As alterações de
  portas existem apenas na cópia local, não são sobrescritas pelos snapshots e
  são descartadas ao voltar à câmara livre. A posição de objetos base recebida
  do servidor atualiza também a geometria usada para colisão local.

## Ainda não migrado

Não há paridade com o jogo WebGL2. A física local é parcial: falta física de
terreno splat, predição contínua e interação física bidirecional dos NPCs, e outras regras; a simulação C++ não inclui toda a
casa gerada no cliente e o jogador local não é autoritativo nem sincronizado.
Faltam interações de mobília, objetos, NPCs e modos de jogo, áudio, editor,
sete NPCs locais da instalação, galeria de bonecas, sombras, efeitos, terreno GPU, materiais equivalentes e
UI completa. A câmara livre não tem colisão. A porta é considerada aberta ou
fechada para colisão sem varrer fisicamente a folha durante a animação.
A cópia local não comprova travessia integral ou segurança da casa.

## Testes

- `node tests/engine/test_webgpu_play.mjs`: colisão com porta, abertura e
  passagem, recusa de fecho sobre jogador, reposição, salto, rampa, movimento
  de portão, separação de NPC, vault de parkour e rig/animação real com IK.
- `test_webgpu_npcs.mjs`: geometria e paleta originais, matrizes de skinning
  para os dois rigs, poses deitadas, identidade e ordem de snapshots.
- `test_webgpu_world_mirror.mjs`, `test_webgpu_scene.mjs`,
  `test_webgpu_assets.mjs` e `test_webgpu_ana.mjs`: snapshots, identidade,
  composição, materiais, GLBs, rig e animação.
- `test_animation_integration.mjs`, `test_webgl_render_regressions.mjs`,
  `test_render_optimizer_and_apa.mjs`: animação/IK e regressões WebGL2.
- Chromium headless: teste de fallback WebGL2 com movimento e salto; inicialização
  do jogo WebGL2 original com movimento e salto, sem erros JS observados;
  os POST dessa execução do navegador foram intercetados em teste.
- Chromium headless **WebGPU sobre SwiftShader/Vulkan**: a prévia Three.js
  apresentou a cena, GLBs e três NPCs base; movimento e salto local funcionaram,
  sem POST nem erros JS. O smoke verifica backend WebGPU, submissão concluída,
  pixels não vazios e input. Renderiza também um NPC isolado, verificando pixels
  não vazios e mudança de 3915 pixels entre frames animados de GPU skinning.
  O mesmo smoke confirma que o modo estrito rejeita o fallback forçado.
  Isto valida WebGPU em rasterização de software neste ambiente; **não** valida
  hardware real, desempenho ou paridade funcional/visual.

### Reproduzir o smoke WebGPU de software em Linux

Este é um setup de teste, não flags que os jogadores tenham de usar. A máquina
precisa das bibliotecas do Chromium e de SwiftShader/Vulkan. Para reproduzir o
ambiente headless usado aqui, instalar ferramentas temporárias fora do repo:

```sh
npm install --prefix /tmp/cuanda-gpu-test @sparticuz/chromium@158.0.0 playwright-core
node --input-type=module -e "const c=(await import('/tmp/cuanda-gpu-test/node_modules/@sparticuz/chromium/build/index.js')).default; console.log(await c.executablePath())"
node -e "const fs=require('fs'),z=require('zlib');fs.writeFileSync('/tmp/cuanda-gpu-test/al2023.tar',z.brotliDecompressSync(fs.readFileSync('/tmp/cuanda-gpu-test/node_modules/@sparticuz/chromium/bin/al2023.tar.br')))"
mkdir -p /tmp/cuanda-gpu-test/al2023 && tar -xf /tmp/cuanda-gpu-test/al2023.tar -C /tmp/cuanda-gpu-test/al2023
./build/cuanda_engine --serve --host 0.0.0.0 --port 8085 --root .
# Noutro terminal, com o servidor ativo:
LD_LIBRARY_PATH=/tmp/cuanda-gpu-test/al2023/lib:/tmp \
VK_ICD_FILENAMES=/tmp/vk_swiftshader_icd.json CHROMIUM_PATH=/tmp/chromium \
PLAYWRIGHT_MODULE=/tmp/cuanda-gpu-test/node_modules/playwright-core CUANDA_SWIFTSHADER=1 \
node tests/engine/test_webgpu_browser_smoke.mjs
```

`CUANDA_URL` pode apontar para outro servidor e `CUANDA_SCREENSHOT` guardar a
captura. Para executar com um Chromium/WebGPU de hardware, não definir
`CUANDA_SWIFTSHADER` nem forçar o ICD; usar `CHROMIUM_PATH` apropriado.

A falha anterior de SwiftShader foi isolada: o dispositivo conseguia executar
um triângulo WebGPU para uma textura fora do ecrã, mas o canvas falhava ao
criar `SharedImageBackingFactory`. Usar Vulkan para o compositor/ANGLE e o ICD
SwiftShader explícito permitiu ao Chromium apresentar o canvas. Isto descreve
este ambiente headless e não garante que resolva todos os dispositivos.

## Dependência

`engine/viewer/js/three-{core,tsl,webgpu,gltfloader,buffergeometryutils,skeletonutils}.js`
são do pacote npm `three@0.187.0`, com importações ajustadas para `/js/` e
alguns espaços de indentação normalizados. Licença MIT em
`docs/third_party/three-js-LICENSE.txt`; não depende de CDN em execução.

### Atenção às suites legadas

Algumas suites de integração existentes usam diretamente `127.0.0.1:8080` e
fazem POSTs que alteram o estado do servidor (incluindo jogador, necessidades e
objetos); outras escrevem relatórios ou cenas de teste. Devem ser executadas
apenas contra uma instância de teste descartável, não uma sessão em uso. O
smoke WebGPU acima não faz POST. Nesta execução das suites legadas, a instância
que já escutava em 8080 foi alterada: os testes fizeram reset/sync do jogador e
movimentaram rádio e mesa (tentando repô-los), além de criarem e limparem
artefactos de teste. Não foi guardado um snapshot para restituir o estado exato.
