# Requisitos — TitaniumVonixx

## Objetivo e tecnologia

Manter a vitrine responsiva existente, preservando o logo original e a identidade visual, e migrar autenticação, perfis, catálogo, histórico e pedidos para Supabase. O frontend é estático em HTML5, Tailwind CDN e módulos JavaScript; usa a chave pública publishable/anon, RLS e RPCs transacionais. Nunca expor service-role no navegador. Não pesquisar na internet nem gerar imagens por IA; manter os placeholders existentes e o logo fornecido sem alteração.

## Loja e catálogo

- Cabeçalho com logo, busca, carrinho e conta do cliente; sem botão Admin visível. A rota secreta existente `?tvx_painel=8526` abre a entrada do Admin.
- Preservar hero, marcas, filtros, catálogo, cores, checkout Pix/cartão demonstrativo, contatos e localização da loja.
- Catálogo inicial contém os seis produtos previamente definidos em `src/core.mjs` e `supabase/setup.sql`; os produtos servidos pela vitrine vêm do Supabase. Produtos têm `inStock`/`stockQty`; saldo não é exibido ao cliente e estoque zerado bloqueia compra. Admin consegue editar, repor, exportar/importar JSON, restaurar padrão e excluir produtos remotos.
- Alterações públicas de catálogo são sincronizadas por leitura Supabase e canal realtime; indisponibilidade/configuração ausente deve ser comunicada, sem apresentar gravação local como sucesso remoto.

## Autenticação, perfil e histórico

- Cadastro/login com e-mail e senha via Supabase Auth, sessão mantida pelo SDK e perfil em `perfis_clientes`.
- Persistir nome, telefone/WhatsApp e endereço padrão remoto; permitir edição em “Meus Dados”. Preencher nome/endereço ao iniciar checkout quando autenticado.
- Google, Microsoft/Azure e Apple usam os fluxos OAuth verdadeiros do Supabase, se devidamente habilitados e configurados pelo lojista. Não apresentar simulação local como autenticação.
- Pedidos vinculados ao utilizador autenticado podem ser consultados em “Histórico de pedidos”; pedidos de visitante podem ser criados sem histórico de conta.
- A autorização Admin não pode depender só do query param ou do hash local: exigir perfil `is_admin`, com políticas RLS/RPC no Postgres. O código local antigo permanece como barreira visual secundária.

## Pedidos, frete e estoque

- Antes de abrir WhatsApp ou exibir pagamento, gravar pedido no Supabase como `pendente`, usando preço, produtos e estoque lidos no banco. Pedido inclui canal, perfil/e-mail quando disponível, modalidade, distância inteira, itens, subtotal, frete, total e status.
- A confirmação de pagamento no Admin invoca uma RPC atômica: baixa quantidades somente após confirmação manual, uma única vez e sem saldo negativo; qualquer insuficiência reverte a transação. Cancelar pedido pendente não baixa estoque. Não afirmar que Pix/WhatsApp foi verificado automaticamente.
- Retirada: grátis. Entrega: cliente pode informar a distância ou pedir estimativa pela localização atual. A estimativa aplica Haversine entre o GPS e a loja (-3.8168, -38.5542), fator urbano 1,25 e `Math.floor`; é apenas aproximada, não consulta rotas. Até 20 km inteiros: R$ 0,50/km; acima de 20 km: R$ 1,00/km; somente ida. No resumo, telas Pix/cartão e WhatsApp, destacar “Subtotal dos produtos”, “Frete (X km — tarifa/km ou Retirada grátis)” e “Total a pagar (Produtos + Frete)”, usando os valores recalculados e devolvidos pelo Supabase. Distância inválida/inexistente não permite registrar um total de entrega inconsistente.
- Continuar exibindo tabs Entrega/Retirada; preservar endereço, observação, GPS e links Google Maps; GPS não deve ser descrito como distância de rota.

## Administração e pagamentos

- Admin usa `?tvx_painel=8526`, valida o hash SHA-256 existente como barreira secundária, e exige a sessão de usuário Supabase cujo perfil tem `is_admin=true`. RLS valida cada escrita e as RPCs sensíveis verificam autorização.
- Gestão remota de produtos e pedidos, filtro por status, Pix configurável no painel (nesta versão permanece no armazenamento local do navegador).
- Pix usa BR Code EMV local, QR e valor total; só habilitar geração útil após os dados de recebedor serem configurados e conferidos pelo lojista. Cartão permanece demonstração sem adquirente, envio, persistência dos dados ou cobrança.

## Limites e configuração obrigatória

- O responsável precisa executar `supabase/setup.sql`, cadastrar/promover a conta administradora e configurar e-mail/redirect URLs. OAuth depende das credenciais e ativação no painel Supabase.
- A chave publishable/anon é pública por desenho; o banco deve permanecer protegido por RLS e funções security-definer validadas. A service-role key nunca deve ser colocada no HTML.
- Um projeto estático não faz geocodificação nem consulta roteamento rodoviário: a estimativa GPS usa Haversine × 1,25 como aproximação urbana. A localização GPS fornece coordenadas, não distância exata da rota. Pix e cartão não são processados/confirmados por gateway.
- Carrinho, distância/endereço temporários e configurações Pix desta versão ficam no localStorage. Autenticação, perfis, catálogo, pedidos e baixa de estoque são remotos; disponibilidade depende do Supabase estar corretamente configurado e online.
