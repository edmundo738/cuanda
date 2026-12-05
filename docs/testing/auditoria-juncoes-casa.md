# Junções da casa existente — correção parcial

## Achados reproduzidos por inspeção das entidades

- Os painéis da laje superior eram produzidos separadamente; a linha entre a laje do corredor e a laje leste deixava uma faixa sem cobertura. Não é necessário concluir a partir de uma imagem que toda a linha visível tinha uma única causa.
- Antes da alteração existiam 29 pares de sólidos de paredes GF/F2 a atravessarem-se nas amostras verificadas. O processo global de correção visual também podia encolher paredes junto às guardas da varanda.
- A laje do piso superior usava parquê de ambos os lados, de modo que o acabamento de pavimento aparecia no teto da divisão inferior.
- O selo do servidor referia-se à cena base, não às entidades adicionadas no browser. Pins impossíveis do WFC coerente podiam ser ignoradas.

## Implementação e verificações

`cics_architectural_connectors.js` usa subtração CSG de caixas para ligar sólidos existentes a novas paredes, lajes e guardas, sem alterar o sólido anfitrião. O gerador da casa conserva os nomes das peças originais para a primeira parte e gera partes adicionais quando necessário. Isto não é uma transação reversível de edição nem uma solução geral para geometrias arbitrárias.

A inspeção SICS [F4] reavalia a união dos volumes das paredes contra as peças previstas e procura interpenetrações; verifica também a cobertura de um corte horizontal da laje, excluindo o poço da escada, e testa sobreposições laje/parede e entre lajes. As peças da laje agora guiam também um forro não sólido de reboco no teto inferior. As guardas da varanda são cortadas contra as paredes, e não o inverso.

Os testes reproduzem uma lacuna de 1 cm, removem entidades reais, exercitam quatro sementes, verificam a cena depois do corretor global e testam pins inválidas, impossíveis e fora da grelha. O selo da HUD agora identifica a auditoria da cena base do servidor como **parcial** e não mostra uma contagem de triângulos como se fosse a cena completa. O SICS também identifica como parcial o âmbito das suas regras e identifica a navegação por portais.

Comandos e saída reais estão em `docs/testing/juncoes-casa-testes.txt`. O binário de testes C++ executado era pré-existente; não foi compilado de novo. As rotas HTTP do viewer e dos módulos foram verificadas com resposta 200.

## Limites e trabalho ainda pendente

Não houve execução visual num browser nem percurso físico do personagem nesta sessão. As junções são para caixas alinhadas ao eixo e a auditoria da laje usa uma única altura horizontal; ela não certifica toda a casa, as malhas GLB, as transições de pavimento, os materiais finais, as portas, a iluminação, a capacidade estrutural ou a circulação de jogo. As sondas usam AABB; uma cena renderizada e testada em movimento continua necessária. O log contém descrições históricas de testes que chamam o BFS por portais de acessibilidade completa: esses nomes não ampliam o que foi realmente verificado.

A casa padrão continua sobretudo uma blueprint de coordenadas fixas. O WFC não é ainda a autoridade que decide a sua planta, nem existe aqui regeneração local transacional. Pins incompatíveis são agora rejeitadas, mas a conversão da casa para composição verdadeira por restrições permanece por fazer. Não se deve tomar o PASS desta auditoria limitada como solução integral do problema comunicado pelo utilizador.
