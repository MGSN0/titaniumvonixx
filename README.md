# TitaniumVonixx

Vitrine responsiva em HTML, Tailwind por CDN e JavaScript ES Modules, com Supabase Auth e Postgres protegidos por RLS/RPC. Arquitetura e escopo: [architecture.md](./architecture.md) e [requirements.md](./requirements.md).

## Preparação do Supabase

1. Crie/abra o projeto Supabase e execute integralmente [`supabase/setup.sql`](./supabase/setup.sql) no SQL Editor. O script configura perfis, catálogo, pedidos, políticas RLS, RPCs de criação/confirmação/cancelamento e produtos iniciais.
2. Em Authentication, cadastre a conta da loja. Depois de entrar uma vez no site para criar o perfil, execute o `UPDATE` comentado no fim do SQL substituindo `SEU_EMAIL_ADMIN` pelo e-mail correto. A chave publishable/anon e o URL do projeto são usados no navegador; nunca use uma service-role key no frontend.
3. Ative o provedor de e-mail/senha em Authentication. Para Google, Microsoft (Azure) ou Apple, ative o provedor correspondente, inclua o domínio publicado/Preview nas URLs permitidas e configure as credenciais e o redirect URI exigidos pelo Supabase e pelo provedor.
4. Cadastre/valide os dados Pix no painel antes de aceitar pagamentos. A configuração Pix desta versão continua guardada neste navegador; autenticação, perfis, produtos e pedidos são remotos.

O painel continua atrás de `?tvx_painel=8526` e da senha SHA-256 existente, mas operações remotas também exigem sessão Supabase autenticada e `perfis_clientes.is_admin = true`. O parâmetro e o hash no cliente são apenas uma barreira adicional, não um segredo de servidor. O papel Admin é imposto pelo RLS e pelas RPCs.

## Preview local

Na pasta raiz, rode `python3 -m http.server 3000 --bind 0.0.0.0` e abra a porta 3000. É necessário servir por HTTP/HTTPS (não `file://`) e estar online para carregar os SDKs/CDNs e o Supabase. Para GitHub Pages ou outro host estático, publique a raiz que contém `index.html`; este site não requer etapa de build nem instalação de dependências. O build `dist/` é usado pela configuração de publicação Manus.

## Pedidos, frete e estoque

O pedido é gravado no Postgres como `pendente` antes de abrir o WhatsApp/mostrar o pagamento; nenhum estoque é abatido nessa etapa. No Admin, confirmar pagamento executa a RPC transacional que baixa todas as unidades ou falha sem alteração parcial; cancelamento não altera estoque. Isso é uma confirmação manual, não uma integração bancária. Cartão permanece demonstrativo, sem cobrança.

O cliente pode informar a distância ou estimá-la pela localização atual. A estimativa usa Haversine × 1,25 (não consulta uma rota real); `Math.floor(distânciaKm)` define os quilômetros tarifáveis; até 20 km inteiros cobra-se R$ 0,50/km, acima de 20 km R$ 1,00/km, somente ida; retirada é grátis. Conta, histórico, catálogo e pedidos sincronizam via Supabase. Carrinho e dados da entrega ficam neste navegador.

## Testes

`node --test tests/*.test.mjs` verifica as regras de domínio, limites de frete, estoque, contas e BR Code. `node --check src/app.mjs` verifica a sintaxe do módulo.
