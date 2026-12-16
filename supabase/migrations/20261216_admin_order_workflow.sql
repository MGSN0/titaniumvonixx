-- Migração aditiva para etapas de pedidos e visibilidade do catálogo.
-- Execute no Supabase SQL Editor em projetos já configurados antes de usar o Admin atualizado.

alter table public.produtos
  add column if not exists ativo boolean not null default true;

-- Pedidos novos não podem incluir produtos ocultos, mesmo em chamadas diretas à RPC.
create or replace function public.create_pending_order(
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

alter table public.pedidos
  add column if not exists status_operacional text not null default 'pendente';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'pedidos_status_operacional_check'
      and conrelid = 'public.pedidos'::regclass
  ) then
    alter table public.pedidos
      add constraint pedidos_status_operacional_check
      check (status_operacional in ('pendente','separado','enviado','concluido'));
  end if;
end;
$$;

create index if not exists pedidos_status_operacional_created_idx
  on public.pedidos(status_operacional, created_at desc);

-- Importações sem o campo ativo preservam o comportamento antigo: produto visível.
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
revoke all on function public.replace_products(jsonb) from public;
grant execute on function public.replace_products(jsonb) to authenticated;

create or replace function public.atualizar_status_operacional_pedido(
  p_pedido_id uuid,
  p_status_operacional text
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order public.pedidos%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Ação exclusiva para administradores.';
  end if;
  if p_status_operacional not in ('pendente','separado','enviado','concluido') then
    raise exception 'Etapa operacional inválida.';
  end if;

  select * into v_order
  from public.pedidos
  where id = p_pedido_id
  for update;
  if not found then raise exception 'Pedido não encontrado.'; end if;
  if v_order.status <> 'pago' then
    raise exception 'Confirme o pagamento antes de atualizar a etapa do pedido.';
  end if;

  update public.pedidos
  set status_operacional = p_status_operacional, updated_at = now()
  where id = p_pedido_id;
end;
$$;

revoke all on function public.atualizar_status_operacional_pedido(uuid,text) from public;
grant execute on function public.atualizar_status_operacional_pedido(uuid,text) to authenticated;
