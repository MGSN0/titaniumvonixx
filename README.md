# TitaniumVonixx

Vitrine responsiva em HTML, Tailwind por CDN e JavaScript ES Modules, com Supabase Auth e Postgres protegidos por RLS/RPC. Arquitetura e escopo: [architecture.md](./architecture.md) e [requirements.md](./requirements.md).

## Preparação do Supabase

1. Crie/abra o projeto Supabase e execute integralmente [`supabase/setup.sql`](./supabase/setup.sql) no SQL Editor. O script configura perfis, catálogo, pedidos, políticas RLS, RPCs de criação/confirmação/cancelamento e produtos iniciais.
   Em um projeto já configurado, execute [`supabase/migrations/20261216_admin_order_workflow.sql`](./supabase/migrations/20261216_admin_order_workflow.sql) uma vez antes de usar as etapas operacionais e a opção de ocultar produtos no catálogo. A migração é aditiva e preserva produtos existentes como ativos.
2. Em Authentication, cadastre a conta da loja. Depois de entrar uma vez no site para criar o perfil, execute o `UPDATE` comentado no fim do SQL substituindo `SEU_EMAIL_ADMIN` pelo e-mail correto. A chave publishable/anon e o URL do projeto são usados no navegador; nunca use uma service-role key no frontend.
3. Ative o provedor de e-mail/senha em Authentication. Para Google, Microsoft (Azure) ou Apple, ative o provedor correspondente, inclua o domínio publicado/Preview nas URLs permitidas e configure as credenciais e o redirect URI exigidos pelo Supabase e pelo provedor.
4. Cadastre/valide os dados Pix no painel antes de aceitar pagamentos. A configuração Pix desta versão continua guardada neste navegador; autenticação, perfis, produtos e pedidos são remotos.

A rota principal de administração é [`admin.html`](./admin.html). Após um login explícito, perfis autorizados são direcionados ao painel; a restauração ou renovação da sessão mantém o usuário na loja. O cabeçalho exibe “Painel Admin” apenas quando o perfil carregado confirma `is_admin = true`. Ao selecionar “Voltar à loja”, a preferência fica ativa durante a sessão da aba. A página dedicada exige `isAdmin === true`, derivado estritamente de `perfis_clientes.is_admin === true`, antes de exibir o painel. O acesso legado por `?tvx_painel=8526` e hash SHA-256 pode continuar disponível como barreira visual secundária; eles não concedem permissão. O papel Admin é imposto pelo RLS e pelas RPCs.

O painel abre na aba **Pedidos**, com filtros, detalhes e atualizações rápidas. **Produtos e estoque** reúne cadastro, edição, reposição, preço, imagem e controle Ativo/Oculto; **Configurações da Loja** edita os dados Pix locais. A troca de aba ocorre sem recarregar a página. Para pedidos pagos, as etapas operacionais são independentes do status financeiro; só a RPC de confirmação de pagamento baixa o estoque.

## Preview local

Na pasta raiz, rode `python3 tools/run_preview.py` e abra a porta 3000. O inicializador gera a configuração pública de Maps no Preview sem incluir a chave privada. É necessário servir por HTTP/HTTPS (não `file://`) e estar online para carregar os SDKs/CDNs e o Supabase. O site permanece um frontend estático, publicado pelo build de `dist/`.

## Pedidos, frete e estoque

O pedido é gravado no Postgres como `pendente` antes de abrir o WhatsApp/mostrar o pagamento; nenhum estoque é abatido nessa etapa. No Admin, confirmar pagamento executa a RPC transacional que baixa todas as unidades ou falha sem alteração parcial; cancelamento não altera estoque. Isso é uma confirmação manual, não uma integração bancária. Cartão permanece demonstrativo, sem cobrança.

A rota de direção é consultada nos bastidores pelo proxy Directions do Manus a partir do endereço informado ou das coordenadas GPS. Entre as rotas alternativas de carro, usa-se a menor duração de trânsito (com duração normal como fallback); a distância é arredondada para baixo a quilômetros inteiros e nunca exibida ao cliente. Até 20 km inteiros cobra-se R$ 0,50/km; acima de 20 km, R$ 1,00/km, somente ida; retirada é grátis. Conta, histórico, catálogo e pedidos sincronizam via Supabase. Carrinho e dados da entrega ficam neste navegador. A distância calculada permanece apenas no estado interno do pedido.

## Testes

`node --test tests/*.test.mjs` verifica as regras de domínio, limites de frete, estoque, contas, perfil Admin, status de catálogo e BR Code. `node --check src/app.mjs`, `node --check src/admin.mjs` e `node --check src/supabase-data.mjs` verificam a sintaxe dos módulos da loja, da administração e do Supabase.
