-- WhatsApp do pipeline (17/12/2026): campos que a função "whatsapp" usa.
-- Rodar depois do 03-pipeline.sql. Pode rodar de novo sem problema.

alter table public.leads add column if not exists bot_pausado boolean not null default false; -- true = o Marcus assumiu a conversa
alter table public.leads add column if not exists wa_ultima timestamptz;                         -- última mensagem do cliente no WhatsApp

-- Acrescenta um item ao histórico sem sobrescrever o que outra chamada gravou ao mesmo tempo.
-- Devolve false se um item com o mesmo "id" (wamid da mensagem) já estiver lá, para não repetir.
create or replace function public.lead_anotar(p_lead uuid, p_item jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update leads set historico = coalesce(historico, '[]'::jsonb) || jsonb_build_array(p_item),
                   atualizado_em = now()
   where id = p_lead
     and (p_item->>'id' is null
          or not exists (select 1 from jsonb_array_elements(coalesce(historico, '[]'::jsonb)) h where h->>'id' = p_item->>'id'));
  get diagnostics n = row_count;
  return n > 0;
end $$;

revoke all on function public.lead_anotar(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.lead_anotar(uuid, jsonb) to service_role;
