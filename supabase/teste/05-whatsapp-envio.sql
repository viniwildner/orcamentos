-- WhatsApp sem a API paga do Claude (17/12/2026).
-- A função "whatsapp" só guarda a mensagem e marca wa_pendente. O Claude do plano do Marcus,
-- nas passadas agendadas, escreve a resposta e chama wa_enviar, que manda pela YCloud direto do banco.
-- A chave da YCloud fica no Vault do Supabase (nunca no repositório):
--   select vault.create_secret('SUA_CHAVE_DA_YCLOUD', 'ycloud_api_key');
--   select vault.create_secret('+5551980199884', 'whatsapp_numero');

create extension if not exists pg_net;

alter table public.leads add column if not exists wa_pendente boolean not null default false; -- mensagem do cliente esperando resposta

create or replace function public.wa_enviar(p_lead uuid, p_texto text)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare k text; n text; fone text; rid bigint;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'ycloud_api_key';
  select decrypted_secret into n from vault.decrypted_secrets where name = 'whatsapp_numero';
  if k is null or n is null then raise exception 'Faltam ycloud_api_key e whatsapp_numero no Vault'; end if;
  select regexp_replace(coalesce(whatsapp, ''), '\D', '', 'g') into fone from leads where id = p_lead;
  if coalesce(fone, '') = '' then raise exception 'Lead sem WhatsApp'; end if;
  rid := net.http_post(
    url := 'https://api.ycloud.com/v2/whatsapp/messages/sendDirectly',
    headers := jsonb_build_object('X-API-Key', k, 'Content-Type', 'application/json'),
    body := jsonb_build_object('from', n, 'to', '+' || fone, 'type', 'text', 'text', jsonb_build_object('body', p_texto)),
    timeout_milliseconds := 15000);
  perform lead_anotar(p_lead, jsonb_build_object('em', now(), 'tipo', 'whatsapp', 'por', 'claude', 'texto', p_texto, 'envio', rid));
  update leads set wa_pendente = false, rascunho = null, atualizado_em = now() where id = p_lead;
  return rid;
end $$;

revoke all on function public.wa_enviar(uuid, text) from public, anon, authenticated;

-- Para conferir um envio: select status_code, content from net._http_response where id = <número devolvido>;
