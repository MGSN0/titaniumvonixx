# Arquitetura e direção visual — TitaniumVonixx

## Produto e arquitetura

Vitrine estática em HTML semântico, Tailwind CSS por CDN e JavaScript em módulos ES, com preview por servidor de arquivos e publicação estática. O navegador usa o SDK Supabase JS com URL e chave publishable/anon (não privilegiada). Supabase Auth mantém sessões e perfis em `perfis_clientes`; Postgres guarda catálogo e pedidos. RLS regula acesso, e funções RPC `security definer` validadas pelo papel admin fazem a gravação do pedido, a confirmação/cancelamento e a substituição do catálogo. Nunca colocar service-role no frontend.

O catálogo público é carregado de `produtos` e atualizado por Realtime. A autenticação de cliente usa e-mail/senha via Supabase Auth; os provedores Google, Microsoft/Azure e Apple usam OAuth real quando habilitados e provisionados no Dashboard. “Meus Dados” atualiza `perfis_clientes`, e histórico lista pedidos vinculados ao usuário. A autorização de administração exige `is_admin` no perfil e RLS/RPC; a senha SHA-256 e o parâmetro `tvx_painel=8526` são apenas barreira visual adicional e não representam segredo confiável.

A árvore inclui `index.html`, `styles.css`, `src/app.mjs` (interações), `src/core.mjs` (regras puras), `src/accounts.mjs` (helpers de identidade), `src/supabase-data.mjs` (SDK/conversões e queries), `src/delivery.mjs` (tarifação e estimativa Haversine reutilizáveis), `supabase/setup.sql` (schema, dados, RLS e RPCs), `tests/` e `assets/logo.png` original. Carrinho, endereço/distância temporários e configuração Pix continuam no `localStorage`; não se guarda mais sessão ou contas manuais no `localStorage`.

O pedido é salvo no Postgres antes de abrir o WhatsApp ou mostrar meios de pagamento. A criação calcula os itens/preços novamente a partir do banco. Estoque só é baixado ao confirmar pagamento manualmente no Admin; a RPC bloqueia pedido, atualiza saldo condicionalmente e muda status na mesma transação para evitar baixas parciais ou estoque negativo. Cancelamentos não mudam o estoque. Isso não é confirmação bancária. O pagamento por cartão segue apenas demonstrativo, sem adquirente.

Frete de entrega é calculado com `Math.floor` sobre os km informados pelo cliente ou estimados por Haversine entre o GPS e a loja (-3.8168, -38.5542), multiplicados por 1,25 como correção urbana aproximada. A estimativa não consulta API/serviço de rotas e não garante o percurso real. Até 20 km inteiros custa R$ 0,50/km; acima de 20, R$ 1,00/km, somente ida. Retirada não tem frete. PIX BR Code segue local com valor calculado e usa QRServer para a imagem; os dados do recebedor permanecem configuração local até existir armazenamento administrativo remoto.

## Alternativas visuais consideradas

- Oficina editorial premium, com azul-marinho e ciano técnico: 0,04.
- Branco clínico de catálogo farmacêutico: 0,07.
- Garagem retrô com grafite e amarelo industrial: 0,08.

Escolha: oficina editorial premium. As probabilidades são deliberadamente baixas, nas caudas, conforme orientação de design do projeto.

## Design

**Design Movement:** editorial automotivo contemporâneo, inspirado em boxes de detalhamento premium e superfícies de pintura vitrificada.

**Core Principles:** contraste forte entre vitrine clara e chamadas escuras; informação de produto fácil de escanear; compra direta com estado visível; tratamento mobile-first.

**Color Philosophy:** azul profundo (`#0369a1`) comunica domínio técnico; azul vivo (`#0284c7`) e ciano (`#06b6d4`) sugerem brilho e água; branco e cinza-gelo dão a sensação de superfície limpa; marinho (`#0f172a`) ancora legibilidade; verde (`#16a34a`) fica reservado para WhatsApp.

**Layout Paradigm:** cabeçalho compacto fixo, hero editorial assimétrico, faixa horizontal de marcas, filtros como trilho de chips rolável, catálogo em cards responsivos, carrinho como drawer lateral e administração/checkout em modais concentrados.

**Signature Elements:** filete ciano que imita reflexo de verniz; selo circular de detalhe automotivo no hero; etiquetas compactas de marca e categoria.

**Interaction Philosophy:** ações com rótulos explícitos; feedback imediato para adicionar/remover; busca e filtros sem recarregar; modais fecham pelo botão, Escape e backdrop; carrinho persiste localmente e o catálogo remoto sincroniza com Supabase.

**Animation:** transições curtas de cor e elevação (150–220 ms), entrada suave de drawer/modal e hover discreto; respeitar `prefers-reduced-motion`.

**Typography System:** pilha de sistema sem dependência de fontes externas; títulos em sans-serif com pesos fortes e espaçamento compacto; corpo confortável e números/preços de alto contraste.

**Brand Essence:** itens de detalhamento profissional para quem cuida da aparência e proteção do carro; técnica, brilho, praticidade. Personalidade: precisa, confiável e direta.

**Brand Voice:** títulos objetivos, com foco em resultado e produto; microcopy simples e sem promessa de prazo/estoque não informada. Exemplos: “Cuidado profissional, brilho que aparece.” e “Escolha seus produtos e combine a entrega pelo WhatsApp.”

**Wordmark & Logo:** exibir o arquivo original fornecido junto ao nome em texto HTML; não recortar, redesenhar, vetorializar ou alterar a marca original.

**Signature Brand Color:** azul profundo automotivo `#0369a1`.
