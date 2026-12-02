-- Pagamento online, clientes e financeiro (02/12/2026).
-- Rode uma vez no SQL Editor do Supabase OFICIAL (orçamentos). Só cria tabelas novas e libera a função de pagamento. Não apaga nem altera nenhum orçamento.


create table if not exists public.clientes (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  documento text,            -- CPF ou CNPJ, só números
  email text,
  whatsapp text,
  cidade text,
  notas text,
  asaas_id text unique,      -- cliente correspondente no Asaas
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.pagamentos (
  id uuid primary key default gen_random_uuid(),
  orcamento_id uuid not null references public.orcamentos(id) on delete cascade,
  cliente_id uuid references public.clientes(id) on delete set null,
  parte text not null check (parte in ('entrada', 'saldo', 'total')),
  forma text not null check (forma in ('pix', 'boleto', 'cartao', 'manual')),
  parcelas int not null default 1,
  valor numeric not null,            -- o que o cliente paga (com acréscimo do cartão, se houver)
  valor_base numeric not null,       -- a parte do orçamento que este pagamento quita
  taxa numeric,                      -- taxa cobrada pelo Asaas
  liquido numeric,                   -- o que cai para você
  status text not null default 'pendente' check (status in ('pendente', 'pago', 'vencido', 'cancelado')),
  vencimento date,
  pago_em timestamptz,
  asaas_id text unique,
  link text,                         -- página de pagamento / boleto do Asaas
  criado_em timestamptz not null default now()
);
create index if not exists pagamentos_orcamento_idx on public.pagamentos (orcamento_id);
create index if not exists pagamentos_pago_idx on public.pagamentos (pago_em desc);

alter table public.clientes enable row level security;
alter table public.pagamentos enable row level security;
drop policy if exists "painel clientes" on public.clientes;
create policy "painel clientes" on public.clientes for all to authenticated using (true) with check (true);
drop policy if exists "painel pagamentos" on public.pagamentos;
create policy "painel pagamentos" on public.pagamentos for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.clientes, public.pagamentos to authenticated;
revoke all on public.clientes, public.pagamentos from anon;
-- O cliente da proposta nunca lê estas tabelas direto: as Edge Functions (no servidor) fazem isso.

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
