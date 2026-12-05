# Laboratório 01 — fundamentos experimentais

O laboratório integrado **ainda não está concluído**. Este incremento introduz e testa dois módulos independentes; não os liga ao editor nem anuncia a geração de uma divisão validada.

- `engine/viewer/js/cics_constraint_core.js`: CSP de domínios finitos com entropia de Shannon, escolha ponderada e determinística por semente, consistência generalizada de arcos, retrocesso, deteção de contradições e rastreio. Regras HARD e FUNCTIONAL restringem a solução; SOFT é registada, mas **não é ainda otimizada**. `qualityScore` calcula uma pontuação separada e não valida soluções.
- `engine/viewer/js/cics_spatial_probe.js`: sondas sobre caixas AABB, incluindo raios, movimento linear e aproximação conservadora do movimento de uma porta. Os volumes de porta e de circulação podem produzir falsos positivos; não substituem colisão exata de malhas, verificação de acessibilidade ou análise estrutural.
- `node tests/engine/test_construction_constraints.mjs`: verifica, entre outras coisas, propagação em cadeia, retrocesso recuperável, contradições, 80 CSPs comparados com pesquisa exaustiva, sondas, e cortes CSG independentes para uma porta e duas janelas. Estes cortes não demonstram uma divisão completa.

## Ainda necessário para o laboratório

Construir um modelo semântico com identidade e relações persistentes; ligar o solver ao núcleo geométrico e às sondas; construir e validar em conjunto o chão, as quatro paredes, a porta, as duas janelas, o mobiliário e a escada com acesso e abertura ao piso superior; implementar edições transacionais/reversíveis e reparação local com proteção das regiões aprovadas; expor no editor o histórico e os resultados reais de validação. É necessário testar a geometria produzida e a preservação das entidades após as edições. O CSP atual não implementa estas operações nem Model Synthesis contínuo.

A pesquisa de suportes enumera combinações finitas: regras com domínios grandes podem ser dispendiosas. O limite de retrocessos informa `backtrack_limit`, não prova que o problema é impossível. A API do solver opera sobre o estado de domínios corrente; para uma nova resolução independente, crie outra instância.
