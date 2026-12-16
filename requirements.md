# Requisitos — TitaniumVonixx

## Objetivo e tecnologia

Manter a vitrine responsiva existente, preservando o logo original e a identidade visual, e migrar autenticação, perfis, catálogo, histórico e pedidos para Supabase. O frontend é estático em HTML5, Tailwind CDN e módulos JavaScript; usa a chave pública publishable/anon, RLS e RPCs transacionais. Nunca expor service-role no navegador. Não pesquisar na internet nem gerar imagens por IA; manter os placeholders existentes e o logo fornecido sem alteração.

## Loja e catálogo

- Cabeçalho com logo, busca, carrinho e conta do cliente. Exibir “Painel Admin” somente quando o perfil carregado do Supabase confirmar `is_admin = true`; abrir `admin.html` sem parâmetro manual. Uma sessão administrativa restaurada ou renovada permanece na loja pública. Redirecionar ao Admin apenas após login explícito; ao escolher “Voltar à loja” no painel, respeitar a preferência durante a sessão da aba. `?tvx_painel=8526` permanece somente como entrada legada ao modal.
- Hero responsivo e enxuto, contendo apenas o título “Brilho e Proteção Profissional para o Seu Carro”, a linha “Vonixx • Vintex • Razux • Zacs” e o botão “Ver Catálogo”; remover slogans, selos, contadores e ornamentos do banner. Preservar marcas, filtros, catálogo, cores, checkout Pix/cartão demonstrativo, contatos e localização da loja.
- Catálogo inicial contém os seis produtos previamente definidos em `src/core.mjs` e `supabase/setup.sql`; os produtos servidos pela vitrine vêm do Supabase. Produtos têm `inStock`/`stockQty` e um sinalizador `active` independente. Itens inativos ficam ocultos; saldo não é exibido ao cliente e estoque zerado bloqueia compra. JSON antigo sem `active` mantém todos os itens ativos. Admin consegue editar, repor, exportar/importar JSON, restaurar padrão, ativar/ocultar e excluir produtos remotos.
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
- Retirada: grátis. Na entrega, a rota de carro é consultada nos bastidores pelo proxy Google Directions do Manus com origem no endereço digitado ou nas coordenadas GPS e destino na loja; solicita alternativas e escolhe a menor duração de trânsito (duração normal como fallback). Arredonda-se a distância em km para baixo, mantém-se somente no estado interno e nunca se mostram quilômetros nem fórmulas ao cliente. Até 20 km inteiros: R$ 0,50/km; acima de 20 km: R$ 1,00/km; somente ida. O total enviado à RPC soma subtotal e frete. Resumo, Pix/cartão e WhatsApp mostram subtotal, apenas o valor do frete e total. Sem rota válida, não se finaliza pedido de entrega.
- Continuar exibindo tabs Entrega/Retirada; preservar endereço, observação, botão GPS e links Google Maps. A origem pode vir do endereço digitado ou das coordenadas capturadas pelo GPS; distância, estimativa e regra tarifária não aparecem na interface.

## Administração e pagamentos

- A página dedicada `admin.html` é o destino principal dos administradores e mantém o conteúdo oculto até confirmar sessão e perfil Supabase com `isAdmin === true` (mapeado exclusivamente de `is_admin === true`). Usuários sem autorização não veem o painel. A primeira aba é **Pedidos**; **Produtos e estoque** e **Configurações da Loja** ficam em painéis separados. A troca entre abas é instantânea, sem recarga.
- O modal legado `?tvx_painel=8526` e seu hash SHA-256 podem permanecer como barreira visual secundária; não concedem autorização sem perfil Supabase. RLS valida cada escrita e as RPCs sensíveis verificam autorização.
- Gestão remota de produtos e pedidos, filtro por status, cadastro e edição de preço/estoque/imagem, reposição rápida e controle Ativo/Oculto no catálogo. Contadores exibem pedidos pendentes/em andamento e produtos.
- Pedido mantém status financeiro separado de `status_operacional` (`pendente`, `separado`, `enviado`, `concluido`). A RPC de etapas exige perfil Admin e pagamento confirmado. Atualizar uma etapa operacional nunca baixa estoque; a baixa continua exclusivamente na confirmação financeira transacional. A aba Configurações da Loja edita os dados Pix, que permanecem no armazenamento local do navegador.
- Pix usa BR Code EMV local, QR e valor total; só habilitar geração útil após os dados de recebedor serem configurados e conferidos pelo lojista. Cartão permanece demonstração sem adquirente, envio, persistência dos dados ou cobrança.

## Limites e configuração obrigatória

- O responsável precisa executar `supabase/setup.sql` em projetos novos. Projetos já configurados precisam aplicar `supabase/migrations/20261216_admin_order_workflow.sql` para adicionar `status_operacional`, `ativo` e atualizar a RPC de importação JSON. Também é necessário cadastrar/promover a conta administradora e configurar e-mail/redirect URLs. OAuth depende das credenciais e ativação no painel Supabase.
- A chave publishable/anon é pública por desenho; o banco deve permanecer protegido por RLS e funções security-definer validadas. A service-role key nunca deve ser colocada no HTML.
- O frontend estático consulta Directions por meio do proxy de mapas do Manus; `MANUS_API_URL` e `MANUS_API_BROWSER_KEY` são configuração browser-safe gerada no build/Preview. `MANUS_API_KEY` não é exposta ao navegador. O proxy precisa estar configurado e disponível; sem rota válida a entrega não pode ser finalizada. Pix e cartão não são processados/confirmados por gateway.
- Carrinho, distância/endereço temporários e configurações Pix desta versão ficam no localStorage. Autenticação, perfis, catálogo, pedidos e baixa de estoque são remotos; disponibilidade depende do Supabase estar corretamente configurado e online.
