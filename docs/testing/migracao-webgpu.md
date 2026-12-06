# Migração WebGPU: prévia experimental

A aplicação principal continua em WebGL2. O botão **WebGPU experimental** ou
`/?renderer=webgpu` abre uma prévia isolada de Three.js r187 (`0.187.0`), sem
alterar o jogo, física, API ou dados do servidor. O renderer inicializa WebGPU
quando disponível; o próprio Three.js usa WebGL2 se não conseguir inicializá-lo.
O painel identifica o backend selecionado. Para testar o fallback explicitamente:
`/?renderer=webgpu&forceWebGL=1`. Um contexto seguro (HTTPS ou localhost) é
necessário para WebGPU. Se o dispositivo for perdido depois da inicialização, a
prévia informa o erro e oferece navegação para o fallback ou o jogo atual.

## O que foi implementado

- Composição independente da cena base recebida do servidor, casa WFC, instalação
  e geometria do Sokoban, reutilizando os geradores e a passagem de coerência;
  os dados recebidos não são alterados nem gravados no servidor.
- Three.js: lotes de caixas instanciadas, rampas nas quatro direções, vidros,
  folhas de portas e móveis compostos, malhas base da API e câmara livre.
  Porta de garagem e algumas variantes de mobiliário são simplificadas. Não há
  interações na prévia.
- A prévia carrega os modelos GLB estáticos da casa com GLTFLoader e reutiliza
  texturas procedurais e imagens albedo/normais do projeto. O mapeamento de UV,
  iluminação e materiais ainda não corresponde exatamente ao shader WebGL2. O
  painel conta itens não portados e falhas de carregamento.
- Ana é apresentada como espelho de leitura do NPC do servidor: o GLB tem um
  rig Cúanda próprio, convertido para `SkinnedMesh`, e usa as matrizes e clips
  do runtime existente. A posição é obtida de `/api/state`, sem enviar comandos
  de jogador; não há IK, posse de objetos ou interação. Estados antigos são
  rejeitados por tick e uma nova época reinicia o estado de animação.
- Espelho de leitura de `world_objects` para os objetos da cena base que já
  possuem visual Three.js: posições/rotações de mobiliário e objetos portáteis,
  incluindo GLBs, e interpolação visual de portas base para o estado aberto ou
  fechado do servidor. Objetos adicionados pelos geradores locais não são
  sincronizados por esta API; sem interação nem colisão. Não há attachment à
  mão do NPC: o visual usa apenas a posição reportada pelo servidor. Identidade
  numérica e textual são verificadas, ticks antigos são ignorados e uma mudança
  de época suspende a sincronização até recarregar a cena; nada é enviado.
- Seleção de backend baseada no backend efetivamente inicializado, não na mera
  presença de `navigator.gpu`. O código atual é um protótipo de visualização,
  não uma implementação equivalente do jogo.

## Ainda não migrado

Não há paridade com o jogo WebGL2. Faltam as demais entidades compostas e as
variantes e interações de portas e móveis; materiais, sombras e céu equivalentes;
efeitos e pós-processamento; terreno GPU; restantes personagens e animações;
física/input do jogador; interações e IK da Ana; NPCs restantes, áudio, modos de
jogo, editor, auditorias visuais, sincronização completa e UI. A câmara da prévia não tem colisão e não altera o estado da simulação. Na
cena servida pelo ambiente de teste em fallback WebGL2, a prévia contou 657
caixas, 18 rampas, 11 portas, 19 móveis estáticos, 5 malhas da API, 22 entidades
não portadas, 54 props GLB carregados e 8 props dinâmicos ausentes. Não
interprete a prévia como prova visual, física ou funcional da casa completa.

## Verificação realizada

- `node tests/engine/test_webgpu_scene.mjs` e `test_webgpu_assets.mjs`:
  composição sem mutar a origem, contabilização, matrizes, rampas, portas,
  móveis, vidro, malha base, materiais, clonagem e falhas de GLB.
- `node tests/engine/test_webgpu_world_mirror.mjs`: atualização de posição,
  porta, identidade, ticks, época, limites de culling e entrada inválida.
- `node tests/engine/test_webgpu_ana.mjs`: GLB real, atributos e skinning do rig,
  clips reais, orientação, matrizes, snapshots e rejeição de tick antigo.
- `node tests/engine/test_webgl_render_regressions.mjs` e
  `node tests/engine/test_render_optimizer_and_apa.mjs`: regressões do renderer
  existente.
- Chromium headless com SwiftShader: a prévia em **WebGL2 forçado** foi aberta,
  a casa foi renderizada; o fallback automático com `navigator.gpu` ausente e
  o jogo WebGL2 padrão também inicializaram sem erros JS observados. A prévia
  mostra os elementos omitidos. Uma execução adicional confirmou a Ana animada
  e atualização dos ticks da API, sem erros JS observados; apenas WebGL2 foi
  testado nessa execução. Novo smoke em WebGL2 forçado verificou espelhos de
  objetos e Ana com ticks reais; uma alteração sintética aplicada apenas em
  memória confirmou a rotação da porta, sem POST ao servidor e sem erros JS.
- A tentativa de WebGPU com SwiftShader neste ambiente inicializou o backend,
  mas o dispositivo foi perdido na primeira renderização (`A valid external
  Instance reference no longer exists`). Não é um teste WebGPU bem-sucedido;
  Um teste independente com um triângulo WebGPU nativo falhou de igual forma,
  inclusive repetido sem `--in-process-gpu`,
  portanto a causa não foi comprovada como específica do renderer da casa.
  Falta executar com WebGPU real num navegador/dispositivo compatível e
  investigar este cenário de software. Também não foi medida paridade visual
  nem desempenho.

## Dependência

Os ficheiros `engine/viewer/js/three-{core,tsl,webgpu,gltfloader,buffergeometryutils,skeletonutils}.js`
foram obtidos do pacote npm `three@0.187.0`. Os caminhos das importações foram alterados para obedecer à rota `/js/` do servidor C++,
e alguns espaços de indentação foram normalizados. Licença MIT:
`docs/third_party/three-js-LICENSE.txt`. Não é necessário CDN em tempo de execução.
