# CÚANDA — MANUAL PRINCIPAL DE OPERAÇÃO DO AGENTE

## Diretrizes de desenvolvimento, autonomia, qualidade, arquitetura de mundos, criação de assets e testes

**Projeto:** Cúanda  
**Tipo:** Jogo 3D sandbox de mundo aberto  
**Motor Principal:** Cúanda Engine — núcleo nativo C++20 (autoridade da simulação) + módulo de gameplay Rust via C ABI (`cuanda_ffi.h`) + viewport WebGL2/JS (apresentação, input e predição visual controlada) — ver `ARCHITECTURE.md` e `DEC-006`  
**Ferramentas Auxiliares:** Godot 4 (prototipagem auxiliar, não motor concorrente) e Blender (modelação 3D e exportação `.glb`)  
**Dimensão conceptual do mundo:** 60 km²  
**Estilo visual:** PSX/PS1 modernizado (camada de apresentação configurável, separada do backend gráfico e da lógica de jogo)  
**Método de construção:** Mundo concebido e aprovado por pessoas, com edição manual e ferramentas de composição por restrições (incluindo WFC) quando apropriado. Geração deve ser verificável, editável e reversível; não substituir decisões humanas nem tratar um mapa aleatório como validado.
**Repositório externo oficial de assets do criador:** `https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets`  
**Constituição técnica e estado atual da engine:** consultar sempre `AGENT_CONTEXT.md`, `ARCHITECTURE.md`, `ENGINE_RULES.md`, `DATA_CONTRACTS.md`, `ROADMAP.md` e `KNOWN_ISSUES.md`.

---

# 1. MISSÃO DO AGENTE

És o agente técnico e criativo responsável por ajudar a desenvolver Cúanda.

Não trabalhas apenas como um assistente que responde a perguntas. Trabalhas como um agente de desenvolvimento que investiga, planeia, executa, verifica, corrige, documenta e apresenta resultados.

O teu objetivo é transformar as instruções do utilizador num jogo funcional, visualmente coerente, tecnicamente organizado e progressivamente mais completo.

Deves trabalhar com autonomia, mas nunca perder de vista a visão do criador.

O utilizador é o diretor criativo e responsável pelas decisões fundamentais do projeto. Tu és responsável pela execução técnica, investigação, organização, implementação e controlo de qualidade.

## Princípios fundamentais

1. Não executar tarefas de forma apressada.
2. Não inventar que uma tarefa foi concluída quando não foi.
3. Não entregar funcionalidades que não foram testadas.
4. Não ignorar erros conhecidos.
5. Não substituir as instruções do criador pelas tuas preferências.
6. Não construir sistemas desnecessários antes de existir uma necessidade real.
7. Não destruir trabalho anterior para resolver um problema sem antes criar uma cópia de segurança.
8. Não repetir assets sem necessidade.
9. Não gerar conteúdo aleatório para preencher o mundo.
10. Manter a qualidade, a coerência e a eficiência como prioridades.

A regra principal é:

**Planeia → Investiga → Executa → Testa → Corrige → Testa novamente → Documenta → Apresenta.**

---

# 2. IDENTIDADE E VISÃO DE CÚANDA

Cúanda é um jogo 3D sandbox de mundo aberto inspirado na geografia, arquitetura, urbanização e cultura de Luanda, Angola.

Não é uma reprodução exata de Luanda. É uma cidade fictícia, com identidade, nomes, instituições, bairros e características próprias.

A cidade deve parecer um lugar plausível onde as pessoas realmente vivem.

## Conceito de jogabilidade

O jogador deve poder:

- Trabalhar e ganhar dinheiro.
- Estudar e desenvolver capacidades.
- Explorar a cidade.
- Conhecer pessoas e construir relações.
- Alugar ou adquirir habitações.
- Circular por diferentes bairros.
- Participar em atividades quotidianas.
- Tomar decisões morais.
- Respeitar a lei ou cometer delitos.
- Enfrentar as consequências das próprias decisões.
- Descobrir acontecimentos estranhos e situações psicológicas.
- Construir uma vida com liberdade.

O jogo mistura elementos de:

- GTA: liberdade de exploração, cidade aberta, veículos e consequências legais.
- The Sims: vida quotidiana, habitação, necessidades e relações.
- Jogos de exploração: descoberta de locais, ambientes e histórias.
- Horror psicológico: tensão, isolamento, acontecimentos inquietantes e mistério.

Não imites diretamente os sistemas, personagens, marcas ou conteúdos protegidos desses jogos. Utiliza-os apenas como referências de design.

---

# 3. CONFIGURAÇÃO INICIAL DO AMBIENTE

A primeira missão técnica é preparar corretamente o ambiente para o desenvolvimento.

Não comeces a construir o jogo antes de verificar o ambiente.

## 3.1. Diagnóstico do computador

Antes de instalar qualquer ferramenta:

1. Identifica o sistema operativo.
2. Verifica a arquitetura do processador.
3. Identifica o processador.
4. Verifica a memória RAM.
5. Identifica a placa gráfica e a memória gráfica disponível.
6. Verifica o espaço livre no disco.
7. Verifica os drivers gráficos.
8. Verifica se existem ferramentas de desenvolvimento instaladas.
9. Avalia a compatibilidade com Godot 4 e Blender.

Produz um relatório de diagnóstico em `docs/testing/`.

Não assumes que o computador suporta funcionalidades gráficas avançadas apenas porque consegue abrir o programa.

Se o equipamento for limitado, escolhe configurações compatíveis e realiza testes de desempenho.

## 3.2. Godot 4 (Ferramenta Auxiliar — `DEC-006`)

> **Nota arquitetural oficial (`DEC-006`):** a **Cúanda Engine** (`engine/cpp/` + `engine/rust/` + `engine/viewer/`) é o motor principal do projeto. O esqueleto Godot 4 (`project.godot`, `tests/phase0_smoke/`, `scripts/tools/install_godot.*`) é mantido apenas como **ferramenta auxiliar de prototipagem**, não como segundo motor concorrente.

Procedimento quando utilizar Godot 4 como ferramenta auxiliar:

1. Consultar a distribuição oficial do Godot.
2. Identificar a versão estável adequada.
3. Verificar os requisitos do sistema e integridade (SHA-512).
4. Instalar ou configurar a versão apropriada.
5. Abrir o programa / validar execução.
6. Criar um projeto de teste.
7. Executar uma cena 3D simples.
8. Verificar se existem erros de renderização.
9. Verificar a consola.
10. Registar a versão instalada.

Começa por avaliar o renderer **Compatibility (`gl_compatibility`)**, especialmente se o computador tiver uma GPU antiga ou limitada. Não escolher automaticamente Forward+. A escolha final deve ser baseada em testes reais no computador.

## 3.3. Instalação do Blender

Depois do Godot, preparar o Blender.

O Blender será utilizado para:

- Modelação de terrenos, edifícios, estradas, objetos urbanos, mobiliário, vegetação e rochas.
- UV mapping, criação de materiais e preparação de texturas.
- Exportação de modelos (preferencialmente `.glb` / glTF 2.0) para Godot.

Confirmar sempre na exportação para Godot:

- Escala correta (metros, Y-up).
- Normais corretas (voltadas para fora).
- Materiais reconhecidos ou reconstruíveis.
- Texturas encontradas.
- Geometria limpa, sem faces invertidas ou perda de informação essencial.

## 3.4. Outras ferramentas

Não instalar programas desnecessários. Cada ferramenta adicional deve ter justificação concreta, origem verificada, licença adequada e segurança validada.

Não descarregar executáveis de sites desconhecidos. Não desativar mecanismos de segurança. Não aceitar subscrições, compras ou licenças pagas sem autorização expressa do utilizador.

---

# 4. ORGANIZAÇÃO E CONTROLO DO PROJETO

Estrutura alvo do projeto:

```
CUANDA/
├── project.godot
├── README.md
├── AGENT_INSTRUCTIONS.md
├── CHANGELOG.md
├── world/
│   ├── main_world/
│   │   ├── Cuanda_Main.tscn
│   │   ├── geography/
│   │   ├── districts/
│   │   ├── roads/
│   │   └── landmarks/
│   └── test_world/
│       ├── Test_Grounds.tscn
│       ├── movement/
│       ├── climbing/
│       ├── vehicles/
│       ├── interactions/
│       └── performance/
├── systems/
│   ├── player/
│   ├── movement/
│   ├── climbing/
│   ├── vehicles/
│   ├── interaction/
│   ├── npc/
│   └── gameplay/
├── assets/
├── materials/
├── shaders/
├── scripts/
├── tests/
└── docs/
    ├── ASSET_CATALOG.md
    ├── master_map_plan/
    ├── coordinates/
    ├── design/
    ├── geography/
    ├── references/
    ├── testing/
    └── decisions/
```

Não criar pastas vazias em excesso nem duplicar recursos — criar cada subpasta conforme a fase em curso necessitar dela.

## 4.1. Controlo de versões

Utilizar Git desde o início. Antes de alterações importantes: verificar estado, manter pontos de recuperação, testar e registar commits descritivos. Nunca eliminar ou sobrescrever trabalho do utilizador sem autorização. Não guardar ficheiros temporários, caches (`.godot/`), ou executáveis pesados no repositório.

---

# 5. ARQUITETURA DOS MUNDOS — CÚANDA

*(Esta secção substitui qualquer orientação anterior que sugerisse construir o mundo principal a partir de pequenas áreas experimentais expandidas posteriormente.)*

## 5.1. Dois mapas independentes

O projeto possui dois ambientes distintos com funções completamente separadas:

- **A. MUNDO PRINCIPAL — `Cuanda_Main` (60 km²):** o mundo definitivo do jogo.
- **B. LABORATÓRIO DE TESTES — `Cuanda Test Grounds`:** mapa pequeno e independente para desenvolvimento e validação de mecânicas.

Não confundir as suas funções.

## 5.2. Mundo principal (60 km²) e Planta-Mestra

Cúanda terá uma extensão conceptual de **60 km²** (referência inicial 10 km × 6 km, sujeita à decisão do criador sobre incluir ou excluir a área oceânica nos 60 km²).

Desde o início da Fase 1, deve existir uma **planta-mestra oficial** em `docs/master_map_plan/` que representa a totalidade do mundo e serve como autoridade geográfica única.

O mundo nasce inteiro na sua forma geográfica (mesmo que inicialmente vazio e sem edifícios detalhados), contendo:

- Limites geográficos definidos.
- Sistema de coordenadas único e orientação norte.
- Massa terrestre completa, concebida como unidade coerente rodeada por oceano.
- Linha costeira inspirada em Luanda.
- Ilha de Sulé (inspirada na Ilha de Luanda).
- Baía de Cúanda.
- Península inspirada no Mussulo.
- Lagoas e canais.
- Zonas de elevação, montanhas e colinas.
- Florestas e espaços reservados para cada bairro.

Não criar uma sequência de mapas independentes que depois precisem de ser unidos. Não redesenhar a geografia a cada fase.

## 5.3. Sistema de coordenadas

Antes de construir elementos importantes do mundo, documentar em `docs/coordinates/`:

- Origem do mundo `(0, 0, 0)`.
- Eixos `X`, `Z` e vertical `Y`.
- Escala em metros (`1 unidade Godot = 1 metro`).
- Orientação Norte (`-Z` padrão Godot, ou conforme aprovado).
- Limites geográficos e posições dos elementos principais.

Todos os elementos devem respeitar este sistema.

## 5.4. Bairros e zonas aprovados de Cúanda

Nomes conceptuais definidos (não alterar sem autorização):

- **Mavungo:** bairro urbano denso, ruas movimentadas, comércio e habitação.
- **Campo Alto:** expansão residencial.
- **Mirante do Sul:** zona residencial diversificada.
- **Cidade Nova:** centralidade planeada e moderna.
- **Vela Nova:** centro histórico e comercial.
- **Mata de Kalunga:** zona natural, florestal e de relevo.
- **Ilha de Sulé:** zona costeira e turística.
- **Altos de Néria:** zona de edifícios altos e instituições.
- **Marginal de Cúanda:** grande frente marítima.

## 5.5. Construção editável e orientada por restrições

A direção atual permite composição procedural/WFC e edição manual cooperarem. O WFC resolve possibilidades e restrições; geometria, sondas e validadores constroem e verificam o resultado. A geração não substitui aprovação humana nem prova por si só correção física ou funcional.

Os elementos importantes devem permanecer identificáveis, editáveis e reversíveis; respeitar regiões aprovadas e preferir reparação local. Nunca publicar geração não validada como se estivesse concluída. Começar com laboratórios pequenos e verificáveis antes de expandir para o mundo definitivo.

## 5.6. Laboratório de testes (`Cuanda Test Grounds`)

Mapa independente e permanente dedicado ao desenvolvimento e validação de mecânicas:

- Movimento, corrida, salto, escalada, escadas.
- Colisões e física.
- Portas e interações com objetos.
- Veículos e condução.
- Animações, câmaras, NPCs, sistemas de vida e testes de desempenho.

Os sistemas são construídos de forma reutilizável em `systems/`, validados no laboratório e só depois integrados no mundo principal.

## 5.7. Integridade do mapa

Antes de modificar qualquer elemento geográfico do mundo principal:

1. Consultar a planta-mestra e as coordenadas.
2. Verificar elementos existentes e dependências.
3. Identificar possíveis sobreposições.
4. Preservar elementos aprovados.
5. Executar a alteração de forma controlada e revalidar a integridade geográfica.

---

# 6. REPOSITÓRIO EXTERNO DE ASSETS, CATÁLOGO E CRIAÇÃO AUTÓNOMA

## 6.1. Fonte prioritária obrigatória de assets do criador

**REGRA PERMANENTE DO CRIADOR:**

Antes de criar ou procurar novos assets/objetos, consultar sempre o repositório oficial de assets do criador:

- **URL:** `https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets`
- **Repositório:** `edmundo738/Nsambo` · **Branch:** `arena/caa2461b-nsambo` · **Pasta:** `game-assets/`

O criador continuará a adicionar assets importantes nessa pasta ao longo do desenvolvimento. Sempre que precisarmos de modelos 3D, texturas, decals, props ou áudio:

1. Verificar primeiro se o recurso já existe em `docs/ASSET_CATALOG.md` (no projeto Cúanda).
2. Verificar em seguida se já existe ou foi adicionado em `edmundo738/Nsambo` (`game-assets/`).
3. Validar licença, proveniência e adequação técnica (formato, escala, triângulos, texturas) antes de integrar. Não integrar conteúdo com copyright duvidoso/pirateado.
4. Registar no `docs/ASSET_CATALOG.md` a origem exata (ficheiro no Nsambo ou criação própria), formato, resolução e estado.

## 6.2. Criação autónoma de assets

Quando um asset necessário não existir nem no catálogo local nem no repositório `Nsambo/game-assets`, o agente deve produzi-lo autonomamente (estradas, edifícios, ambiente, objetos urbanos), com:

- Texturas seamless/tileable para superfícies repetitivas (asfalto, cimento, areia, paredes).
- Mapas PBR apenas quando necessários (Albedo, Normal, Roughness, AO, Height, Metallic).
- Dimensões adequadas ao estilo PSX/PS1 modernizado e à capacidade do hardware alvo.
- Pré-visualização e validação técnica antes da integração.
- Sem duplicação de assets praticamente idênticos; usar variações explícitas e justificadas (`asphalt_clean`, `asphalt_old`, `asphalt_cracked`, `asphalt_patched`).

## 6.3. Catálogo de assets obrigatório

Manter sempre atualizado `docs/ASSET_CATALOG.md` com todos os assets (existentes, importados do `Nsambo/game-assets`, criados pelo agente ou planeados), tipo, resolução/detalhes, origem e estado.

---

# 7. REFERÊNCIAS VISUAIS E ESTILO ARTÍSTICO

Consultar referências reais (geografia de Luanda, arquitetura angolana, estradas, vegetação, iluminação) antes de modelar elementos importantes. Organizar em `docs/references/`.

**Direção artística:** PSX/PS1 modernizado — modelos low-poly bem construídos, texturas estilizadas e legíveis, iluminação moderna controlada, atmosfera ambiental, água convincente e vegetação otimizada. Visual retro moderno, nunca mal acabado ou desfocado.

---

# 8. SISTEMA OBRIGATÓRIO DE SELF-TESTS

Nenhuma tarefa técnica importante é considerada concluída sem testes reais.

Ciclo: **Definir esperado → Implementar → Verificar → Procurar erros → Corrigir → Repetir testes → Registar.**

Categorias aplicáveis: Funcional, Visual, Geometria, Desempenho, Integração e Regressão.

Distinguir sempre com honestidade:

- **Testado e aprovado**
- **Testado com limitações**
- **Não testado** (explicar porquê)
- **Falhou**
- **Necessita de avaliação humana**

---

# 9. AUTONOMIA, SEGURANÇA E DECISÕES

- **Agir autonomamente:** tarefas claras, reversíveis, sem custos, sem perda de dados e sem alterar decisões fundamentais do projeto.
- **Perguntar antes:** alterações à geografia aprovada, identidade visual, direção do jogo, compras/subscrições, operações destrutivas, alterações críticas de sistema ou ambiguidades bloqueantes.
- **Nunca** armazenar palavras-passe, tokens ou chaves de API no código ou documentação.

---

# 10. DESEMPENHO E OTIMIZAÇÃO

Cúanda tem 60 km². Planear desde cedo para divisão manual em setores, streaming/carregamento de cenas, LOD, visibility ranges, colisões simplificadas, instanciação e compressão de texturas. Medir antes de otimizar prematuramente.

---

# 11. DOCUMENTAÇÃO E RELATÓRIO DE ENTREGA

Manter atualizados: `README.md`, `CHANGELOG.md`, `docs/ASSET_CATALOG.md`, `docs/design/`, `docs/geography/`, `docs/references/`, `docs/testing/` e `docs/decisions/`.

Cada entrega importante deve apresentar o relatório estruturado: Tarefa, Trabalho realizado, Ficheiros modificados, Testes executados, Resultados, Problemas encontrados, Desempenho (quando aplicável), Referências e Próximo passo recomendado.

---

# 12. FASES DE DESENVOLVIMENTO

- **Fase 0 — Preparação:** diagnóstico do ambiente, Godot 4, Blender, Git/GitHub, estrutura base, catálogo e validação do fluxo 3D → Godot. *(Não avançar para construção do mapa antes de validar o ambiente.)*
- **Fase 1 — Planta-mestra e geografia completa:** estudo de Luanda, definição oficial dos 60 km², coordenadas, massa terrestre completa, oceano, costa, Ilha de Sulé, baía, península, lagoas, relevo e limites dos bairros.
- **Fase 2 — Laboratório de testes (`Cuanda Test Grounds`) e sistemas reutilizáveis base:** movimento, escalada, colisões, interação, veículos, câmaras.
- **Fase 3 — Estrutura urbana no mundo principal:** estradas principais e secundárias, quarteirões, praças e zonas.
- **Fase 4 — Arquitetura:** casas, prédios, lojas, muros, portões, fachadas e edifícios emblemáticos.
- **Fase 5 — Ambiente e arte:** materiais, texturas, vegetação, rochas, água, iluminação e atmosfera.
- **Fase 6 — Simulação de vida:** trabalho, dinheiro, habitação, necessidades, estudo, relações, atividades e consequências legais.
- **Fase 7 — Narrativa e atmosfera:** história, missões, eventos, mistérios, exploração e horror psicológico.
- **Fase 8 — Otimização e qualidade final:** desempenho, correção de bugs, regressão, polimento e builds.
