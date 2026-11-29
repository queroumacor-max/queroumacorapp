-- Conformidade #3 (29/11/2026) — REGISTROS DE ACESSO A APLICAÇÃO (Marco Civil
-- da Internet, Lei 12.965/2014, art. 15: o provedor de aplicação organizado de
-- forma comercial deve guardar os registros de acesso — IP + data/hora — por
-- 6 MESES, em ambiente controlado e seguro).
--
-- Até aqui o app não guardava NADA disso: não havia como atender uma ordem
-- judicial pedindo "quem acessou deste IP em tal data". Esta migration cria o
-- registro e o EXPURGO automático aos ~6 meses (guardar MUITO além disso vira
-- o problema oposto — minimização da LGPD).
--
-- O ponto de escrita é o login (rota /api/auth/set-session-cookie, chamada em
-- todo signIn bem-sucedido): grava IP + user-agent + user_id, best-effort, via
-- service_role, sem bloquear o login. O código TOLERA esta tabela ausente
-- (insert !ok → segue), então pode subir ANTES deste SQL sem quebrar o login —
-- só não registra até rodar aqui.
--
-- RODAR NO SQL EDITOR DO PROJETO "queroumacor@gmail.com's Project"
-- (uwqebaqweehiljsqkifm). Idempotente. Precisa da extensão pg_cron (já usada
-- pelos outros expurgos do projeto).

-- 1) Tabela -----------------------------------------------------------------
create table if not exists public.access_logs (
  id          bigserial primary key,
  -- FK pra profiles com ON DELETE SET NULL: se a pessoa EXCLUIR a conta, o
  -- identificador some (LGPD), mas o registro de acesso em si — IP + data/hora
  -- — PERMANECE pelos 6 meses (Marco Civil). Os dois lados atendidos.
  user_id     uuid references public.profiles(id) on delete set null,
  ip_address  text,
  user_agent  text,
  created_at  timestamptz not null default now()
);

-- Índice do expurgo (varredura por data) e de consulta por período.
create index if not exists idx_access_logs_created_at
  on public.access_logs (created_at);
-- Consulta "quais acessos deste usuário" (ordem judicial / titular LGPD).
create index if not exists idx_access_logs_user
  on public.access_logs (user_id, created_at desc);

-- 2) RLS --------------------------------------------------------------------
-- Dado sensível (IP de pessoa física). Ninguém logado lê, exceto admin do
-- portal. A ESCRITA é só por service_role (a rota de login), que ignora RLS —
-- por isso NÃO existe policy de INSERT pra authenticated/anon (fecha gravação
-- forjada direto pelo PostgREST).
alter table public.access_logs enable row level security;

drop policy if exists access_logs_select_admin on public.access_logs;
create policy access_logs_select_admin
  on public.access_logs
  for select
  to authenticated
  using (public.is_portal_admin());

-- 3) Expurgo aos ~6 meses ---------------------------------------------------
-- Marco Civil exige guardar PELO MENOS 6 meses; a LGPD pede não guardar além
-- do necessário. 190 dias = 6 meses + folga operacional pequena (nunca apaga
-- antes dos 6 meses, nunca retém muito além). SECURITY DEFINER pra rodar no
-- cron sem depender de quem agenda; search_path fixo (hardening padrão).
create or replace function public.purge_access_logs()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  delete from public.access_logs
   where created_at < now() - interval '190 days';
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.purge_access_logs() from public;
grant execute on function public.purge_access_logs() to service_role;

-- 4) Cron diário ------------------------------------------------------------
-- 04:40 UTC (01:40 Brasília), fora do horário de pico. cron.schedule é
-- idempotente (substitui job de mesmo nome).
select cron.schedule(
  'purge-access-logs',
  '40 4 * * *',
  $$ select public.purge_access_logs(); $$
);

-- 5) Conferência (deve voltar tudo true) -----------------------------------
select
  (select to_regclass('public.access_logs') is not null)                              as tabela_existe,
  (select relrowsecurity from pg_class where oid = 'public.access_logs'::regclass)     as rls_ligada,
  (select exists (select 1 from pg_policies
                   where schemaname='public' and tablename='access_logs'
                     and policyname='access_logs_select_admin'))                        as policy_admin,
  (select exists (select 1 from pg_proc
                   where proname='purge_access_logs' and pronamespace='public'::regnamespace)) as funcao_expurgo,
  (select exists (select 1 from cron.job where jobname='purge-access-logs'))            as cron_agendado;
