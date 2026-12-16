-- TitaniumVonixx — executar uma vez no Supabase SQL Editor.
-- A chave publishable/anon é pública. NUNCA coloque service_role no navegador.
-- Depois do cadastro do usuário administrador, veja a instrução no final.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.perfis_clientes (
  id uuid primary key references auth.users(id) on delete cascade,
  nome_completo text not null default '',
  whatsapp text not null default '',
  endereco_padrao text not null default '',
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.produtos (
  id text primary key,
  nome text not null,
  marca text not null,
  categoria text not null,
  descricao text not null,
  preco numeric(12,2) not null check (preco > 0),
  imagem_url text,
  stock_qty integer not null default 10 check (stock_qty >= 0),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.produtos add column if not exists ativo boolean not null default true;

create table if not exists public.pedidos (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid references auth.users(id) on delete set null,
  nome_cliente text not null,
  email_cliente text not null default '',
  whatsapp text not null default '',
  canal text not null default 'WhatsApp' check (canal in ('WhatsApp','Pix','Cartão demonstrativo')),
  modalidade text not null check (modalidade in ('delivery','pickup')),
  endereco text not null default '',
  observacao text not null default '',
  distancia_km integer,
  descricao_frete text not null default '',
  itens jsonb not null check (jsonb_typeof(itens) = 'array'),
  subtotal numeric(12,2) not null check (subtotal >= 0),
  frete numeric(12,2) not null default 0 check (frete >= 0),
  total numeric(12,2) not null check (total >= 0),
  status text not null default 'pendente' check (status in ('pendente','pago','cancelado')),
  status_operacional text not null default 'pendente',
  constraint pedidos_status_operacional_check check (status_operacional in ('pendente','separado','enviado','concluido')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.pedidos add column if not exists observacao text not null default '';
alter table public.pedidos add column if not exists status_operacional text not null default 'pendente';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pedidos_status_operacional_check' and conrelid = 'public.pedidos'::regclass) then
    alter table public.pedidos add constraint pedidos_status_operacional_check
      check (status_operacional in ('pendente','separado','enviado','concluido'));
  end if;
end;
$$;

create index if not exists pedidos_cliente_created_idx on public.pedidos(cliente_id, created_at desc);
create index if not exists pedidos_status_created_idx on public.pedidos(status, created_at desc);
create index if not exists pedidos_status_operacional_created_idx on public.pedidos(status_operacional, created_at desc);

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select p.is_admin from public.perfis_clientes p where p.id = auth.uid()), false)
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.perfis_clientes (id, nome_completo, whatsapp, endereco_padrao)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nome_completo', new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.raw_user_meta_data->>'whatsapp', ''),
    coalesce(new.raw_user_meta_data->>'endereco_padrao', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_titanium on auth.users;
create trigger on_auth_user_created_titanium
after insert on auth.users
for each row execute function public.handle_new_user();

alter table public.perfis_clientes enable row level security;
alter table public.produtos enable row level security;
alter table public.pedidos enable row level security;

grant usage on schema public to anon, authenticated;
grant select on public.produtos to anon, authenticated;
grant insert, update, delete on public.produtos to authenticated;
grant select on public.perfis_clientes to authenticated;
revoke update on public.perfis_clientes from authenticated;
grant update (nome_completo, whatsapp, endereco_padrao, updated_at) on public.perfis_clientes to authenticated;
grant select on public.pedidos to authenticated;

drop policy if exists "cliente le proprio perfil" on public.perfis_clientes;
create policy "cliente le proprio perfil" on public.perfis_clientes
for select to authenticated using (id = auth.uid() or public.is_admin());
drop policy if exists "cliente atualiza proprio perfil" on public.perfis_clientes;
create policy "cliente atualiza proprio perfil" on public.perfis_clientes
for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "catalogo publico" on public.produtos;
create policy "catalogo publico" on public.produtos
for select to anon, authenticated using (true);
drop policy if exists "admin cria produto" on public.produtos;
create policy "admin cria produto" on public.produtos
for insert to authenticated with check (public.is_admin());
drop policy if exists "admin edita produto" on public.produtos;
create policy "admin edita produto" on public.produtos
for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin remove produto" on public.produtos;
create policy "admin remove produto" on public.produtos
for delete to authenticated using (public.is_admin());

drop policy if exists "cliente ve seus pedidos ou admin ve todos" on public.pedidos;
create policy "cliente ve seus pedidos ou admin ve todos" on public.pedidos
for select to authenticated using (cliente_id = auth.uid() or public.is_admin());

drop function if exists public.create_pending_order(text,text,text,text,text,integer,jsonb);
drop function if exists public.create_pending_order(text,text,text,text,text,text,integer,jsonb);
create function public.create_pending_order(
  p_nome_cliente text,
  p_whatsapp text,
  p_canal text,
  p_modalidade text,
  p_endereco text,
  p_observacao text,
  p_distancia_km integer,
  p_itens jsonb
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_item jsonb;
  v_product public.produtos%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_subtotal numeric(12,2) := 0;
  v_shipping numeric(12,2) := 0;
  v_distance integer;
  v_address text;
  v_note text := left(trim(coalesce(p_observacao,'')), 500);
  v_description text;
  v_quantity integer;
  v_name text := left(trim(coalesce(p_nome_cliente,'')), 100);
  v_phone text := left(trim(coalesce(p_whatsapp,'')), 40);
  v_email text := coalesce(auth.jwt()->>'email','');
begin
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'O pedido precisa conter itens.';
  end if;
  if length(v_name) < 2 then raise exception 'Informe o nome do cliente.'; end if;
  if p_canal not in ('WhatsApp','Pix','Cartão demonstrativo') then raise exception 'Canal de pedido inválido.'; end if;
  if p_modalidade not in ('delivery','pickup') then raise exception 'Modalidade inválida.'; end if;
  if p_modalidade = 'delivery' then
    if length(trim(coalesce(p_endereco,''))) < 5 then raise exception 'Informe o endereço de entrega.'; end if;
    if p_distancia_km is null or p_distancia_km < 0 then raise exception 'Informe a distância em quilômetros inteiros.'; end if;
    v_distance := p_distancia_km;
    v_shipping := case when v_distance <= 20 then v_distance * 0.50 else v_distance * 1.00 end;
    v_address := left(trim(p_endereco), 500);
    v_description := format('Distância: %s km (quilômetros inteiros, arredondados para baixo) · Frete: R$ %s', v_distance, to_char(v_shipping, 'FM999999990.00'));
  else
    v_distance := null;
    v_shipping := 0;
    v_address := 'Av. Bernardo Manuel 10371 loja B, Fortaleza - CE';
    v_description := 'Retirada na loja — grátis';
  end if;

  for v_item in select value from jsonb_array_elements(p_itens)
  loop
    if coalesce(v_item->>'product_id','') = '' then raise exception 'Item sem produto.'; end if;
    v_quantity := (v_item->>'quantidade')::integer;
    if v_quantity < 1 or v_quantity > 99 then raise exception 'Quantidade inválida.'; end if;
    select * into v_product from public.produtos where id = v_item->>'product_id';
    if not found then raise exception 'Produto não encontrado.'; end if;
    if v_product.ativo is not true then raise exception 'Produto indisponível no catálogo: %.', v_product.nome; end if;
    if v_product.stock_qty < v_quantity then raise exception 'Estoque insuficiente para %.', v_product.nome; end if;
    v_subtotal := v_subtotal + v_product.preco * v_quantity;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_product.id,
      'nome', v_product.nome,
      'preco_unitario', v_product.preco,
      'quantidade', v_quantity
    ));
  end loop;

  insert into public.pedidos (
    id, cliente_id, nome_cliente, email_cliente, whatsapp, canal, modalidade,
    endereco, observacao, distancia_km, descricao_frete, itens, subtotal, frete, total, status
  ) values (
    v_id, v_uid, v_name, v_email, v_phone, p_canal, p_modalidade,
    v_address, v_note, v_distance, v_description, v_items, v_subtotal, v_shipping,
    v_subtotal + v_shipping, 'pendente'
  );
  return jsonb_build_object(
    'id', v_id, 'subtotal', v_subtotal, 'frete', v_shipping, 'total', v_subtotal + v_shipping,
    'distancia_km', v_distance, 'descricao_frete', v_description, 'items', v_items
  );
end;
$$;

grant execute on function public.create_pending_order(text,text,text,text,text,text,integer,jsonb) to anon, authenticated;

create or replace function public.confirmar_pagamento_pedido(p_pedido_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order public.pedidos%rowtype;
  v_item jsonb;
  v_quantity integer;
  v_product_id text;
begin
  if not public.is_admin() then raise exception 'Ação exclusiva para administradores.'; end if;
  select * into v_order from public.pedidos where id = p_pedido_id for update;
  if not found then raise exception 'Pedido não encontrado.'; end if;
  if v_order.status <> 'pendente' then raise exception 'Este pedido já foi processado.'; end if;
  for v_item in
    select value from jsonb_array_elements(v_order.itens)
    order by value->>'product_id'
  loop
    v_product_id := v_item->>'product_id';
    v_quantity := (v_item->>'quantidade')::integer;
    update public.produtos
      set stock_qty = stock_qty - v_quantity, updated_at = now()
      where id = v_product_id and stock_qty >= v_quantity;
    if not found then raise exception 'Estoque insuficiente para concluir o pedido (%).', v_item->>'nome'; end if;
  end loop;
  update public.pedidos set status = 'pago', status_operacional = 'pendente', updated_at = now() where id = p_pedido_id;
end;
$$;
grant execute on function public.confirmar_pagamento_pedido(uuid) to authenticated;

create or replace function public.add_product_stock(p_product_id text, p_quantity integer)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare v_stock integer;
begin
  if not public.is_admin() then raise exception 'Ação exclusiva para administradores.'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'Informe uma reposição positiva.'; end if;
  update public.produtos set stock_qty = stock_qty + p_quantity, updated_at = now()
    where id = p_product_id and stock_qty <= 2147483647 - p_quantity
    returning stock_qty into v_stock;
  if v_stock is null then raise exception 'Produto não encontrado ou quantidade excede o limite.'; end if;
  return v_stock;
end;
$$;
grant execute on function public.add_product_stock(text,integer) to authenticated;

create or replace function public.cancelar_pedido(p_pedido_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Ação exclusiva para administradores.'; end if;
  update public.pedidos set status = 'cancelado', updated_at = now()
    where id = p_pedido_id and status = 'pendente';
  if not found then raise exception 'Pedido não encontrado ou já processado.'; end if;
end;
$$;
grant execute on function public.cancelar_pedido(uuid) to authenticated;

create or replace function public.atualizar_status_operacional_pedido(p_pedido_id uuid, p_status_operacional text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare v_order public.pedidos%rowtype;
begin
  if not public.is_admin() then raise exception 'Ação exclusiva para administradores.'; end if;
  if p_status_operacional not in ('pendente','separado','enviado','concluido') then raise exception 'Etapa operacional inválida.'; end if;
  select * into v_order from public.pedidos where id = p_pedido_id for update;
  if not found then raise exception 'Pedido não encontrado.'; end if;
  if v_order.status <> 'pago' then raise exception 'Confirme o pagamento antes de atualizar a etapa do pedido.'; end if;
  update public.pedidos set status_operacional = p_status_operacional, updated_at = now() where id = p_pedido_id;
end;
$$;
revoke all on function public.atualizar_status_operacional_pedido(uuid,text) from public;
grant execute on function public.atualizar_status_operacional_pedido(uuid,text) to authenticated;

create or replace function public.replace_products(p_products jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Ação exclusiva para administradores.'; end if;
  if jsonb_typeof(p_products) <> 'array' then raise exception 'O conteúdo precisa ser uma lista de produtos.'; end if;
  delete from public.produtos;
  insert into public.produtos (id, nome, marca, categoria, descricao, preco, imagem_url, stock_qty, ativo)
  select x.id, x.nome, x.marca, x.categoria, x.descricao, x.preco, x.imagem_url, x.stock_qty, coalesce(x.ativo, true)
  from jsonb_to_recordset(p_products) as x(
    id text, nome text, marca text, categoria text, descricao text,
    preco numeric, imagem_url text, stock_qty integer, ativo boolean
  );
end;
$$;
grant execute on function public.replace_products(jsonb) to authenticated;

-- Produtos iniciais da TitaniumVonixx. ON CONFLICT DO NOTHING preserva dados já editados.
insert into public.produtos (id,nome,marca,categoria,descricao,preco,imagem_url,stock_qty) values
('v-floc-vonixx-500ml','V-Floc Vonixx 500ml','Vonixx','Lavagem','Lava-autos super concentrado de pH neutro com alto poder de lubrificação e brilho.',34.90,'https://placehold.co/600x600/0284c7/ffffff?text=V-Floc%20Vonixx%20500ml',10),
('blend-ceramic-carnauba-500ml','Blend Ceramic & Carnauba Spray Wax 500ml','Vonixx','Ceras e Proteção','Cera híbrida de SiO2 e carnaúba tipo 1 que promove hidrorrepelência e brilho quente.',59.90,'https://placehold.co/600x600/0284c7/ffffff?text=Blend%20Ceramic%20%26%20Carnauba%20Spray%20Wax%20500ml',10),
('sintra-fast-500ml','Sintra Fast 500ml','Vonixx','Limpeza Interna','Limpador bactericida flotador universal de pH balanceado para painéis, bancos e carpetes.',29.90,'https://placehold.co/600x600/0284c7/ffffff?text=Sintra%20Fast%20500ml',10),
('delet-limpador-pneus-borrachas-500ml','Delet Limpador de Pneus e Borrachas 500ml','Vintex','Pneus e Plásticos','Limpador de alta performance desenvolvido para remoção de sujeira severa em pneus e borrachas.',39.90,'https://placehold.co/600x600/0284c7/ffffff?text=Delet%20Limpador%20de%20Pneus%20e%20Borrachas%20500ml',10),
('makker-restaurador-plasticos-500ml','Makker Restaurador de Plásticos 500ml','Razux','Pneus e Plásticos','Renovador e condicionador de plásticos externos que devolve o aspecto original sem engordurar.',44.90,'https://placehold.co/600x600/0284c7/ffffff?text=Makker%20Restaurador%20de%20Pl%C3%A1sticos%20500ml',10),
('higicouro-limpador-couro-500ml','Higicouro Limpador de Couro 500ml','Zacs','Limpeza Interna','Limpador de couro desenvolvido para remover impurezas e renovar sem ressecar o material.',36.90,'https://placehold.co/600x600/0284c7/ffffff?text=Higicouro%20Limpador%20de%20Couro%20500ml',10)
on conflict (id) do nothing;

-- Supabase Dashboard > Authentication > Users: cadastre o e-mail do lojista.
-- Depois substitua o e-mail abaixo e execute para autorizar o perfil como administrador:
-- update public.perfis_clientes p set is_admin = true
-- from auth.users u where p.id = u.id and lower(u.email) = lower('SEU_EMAIL_ADMIN');

-- Habilita atualizações de catálogo em tempo real se ainda não estiver na publicação.
do $$ begin
  alter publication supabase_realtime add table public.produtos;
exception when duplicate_object then null;
when undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.pedidos;
exception when duplicate_object then null;
when undefined_object then null;
end $$;
