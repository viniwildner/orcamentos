-- Pipeline de prospecção e vendas (dez/2026).
-- Rode depois de 02-clientes-pagamentos.sql, no SQL Editor do projeto de TESTE.
-- Cada empresa abordada é um "lead". Etapas:
--   abordar    prévia e mensagem prontas, esperando o Marcus enviar
--   abordado   mensagem enviada, esperando resposta (follow-up depois de alguns dias)
--   conversa   respondeu; Claude está fazendo o briefing
--   orcar      briefing pronto: vez do Marcus montar o orçamento
--   orcamento  orçamento enviado ao cliente
--   fechado    aprovado / pago
--   perdido    não quis, sem resposta depois do follow-up, ou não serve

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  empresa text not null,
  contato text,                    -- nome de quem responde, quando houver
  segmento text,
  cidade text,
  leva text,                       -- ex.: "Contabilidade RS · 14/12/2026"
  nota numeric,                    -- nota no Google
  avaliacoes int,
  site text,
  problema text,                   -- principal problema do site, em uma frase
  email text,
  whatsapp text,                   -- só números
  instagram text,
  previa text,                     -- link da prévia em wildner-previas
  canal text default 'email' check (canal in ('email', 'whatsapp')),
  etapa text not null default 'abordar' check (etapa in ('abordar', 'abordado', 'followup', 'conversa', 'orcar', 'orcamento', 'fechado', 'perdido')),
  abordado_em timestamptz,
  respondeu_em timestamptz,
  followups int not null default 0,
  followup_em timestamptz,         -- último follow-up enviado
  proximo text,                    -- próximo passo, em uma frase (ex.: "Rascunho de follow-up no contato@ esperando seu ok")
  resumo text,                     -- o que o cliente disse por último, em poucas palavras
  rascunho text,                   -- próxima mensagem de WhatsApp escrita pelo Claude, pronta para enviar
  briefing jsonb,                  -- respostas do briefing
  briefing_em timestamptz,
  orcamento_id uuid references public.orcamentos(id) on delete set null,
  motivo_perda text,
  historico jsonb not null default '[]'::jsonb,   -- [{em, tipo, texto, por}]
  token uuid not null default gen_random_uuid() unique,  -- link público do briefing
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists leads_etapa_idx on public.leads (etapa);
create index if not exists leads_email_idx on public.leads (lower(email));

alter table public.leads enable row level security;
drop policy if exists "painel leads" on public.leads;
create policy "painel leads" on public.leads for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.leads to authenticated;
revoke all on public.leads from anon;

-- Briefing pelo link (sem login): o cliente só vê o nome da empresa e só grava as respostas.
create or replace function public.get_briefing(p_token uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object('empresa', empresa, 'contato', contato, 'respondido', briefing_em is not null, 'respostas', briefing)
  from leads where token = p_token and etapa <> 'perdido';
$$;

create or replace function public.enviar_briefing(p_token uuid, p_respostas jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  if p_respostas is null or jsonb_typeof(p_respostas) <> 'object' or length(p_respostas::text) > 20000 then
    raise exception 'Respostas inválidas';
  end if;
  update leads set
    briefing = p_respostas,
    briefing_em = now(),
    etapa = case when etapa in ('abordar', 'abordado', 'followup', 'conversa') then 'orcar' else etapa end,
    respondeu_em = coalesce(respondeu_em, now()),
    proximo = case when etapa in ('abordar', 'abordado', 'followup', 'conversa') then 'Briefing respondido: montar o orçamento' else proximo end,
    historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'tipo', 'briefing', 'texto', 'Cliente respondeu o briefing pelo link', 'por', 'cliente')),
    atualizado_em = now()
  where token = p_token and etapa <> 'perdido'
  returning id into v_id;
  return v_id is not null;
end;
$$;

revoke all on function public.get_briefing(uuid), public.enviar_briefing(uuid, jsonb) from public;
grant execute on function public.get_briefing(uuid), public.enviar_briefing(uuid, jsonb) to anon, authenticated;
