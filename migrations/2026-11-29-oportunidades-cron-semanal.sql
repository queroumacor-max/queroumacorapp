-- Leitura automática dos murais (Vida de Síndico): de "a cada 2 dias" para
-- "1 vez por semana" (2026-11-29, pedido do usuário). O cron segue batendo de
-- 15 em 15 min, mas a função só libera a cada 7 dias (a contar de 12/11/2026),
-- dentro de uma janela de 3 h cujo começo gira entre 9h, 14h, 11h e 16h de
-- Brasília (agora a cada SEMANA, não a cada 2 dias). 12 disparos x 12 murais
-- = até 144 por janela, cobre os ~120 murais ativos numa única janela.
--
-- O nome da função continua "...alternada" de propósito (o cron já chama ela;
-- renomear exigiria reescrever o agendamento). Idempotente: CREATE OR REPLACE
-- + cron.schedule sobrescrevem o estado atual seja ele qual for (2 dias ou 4h).
--
-- RODAR NO SQL EDITOR do projeto "queroumacor@gmail.com's Project".

CREATE OR REPLACE FUNCTION public.run_oportunidades_varredura_alternada() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$ DECLARE agora timestamp := now() AT TIME ZONE 'America/Sao_Paulo'; d int := agora::date - date '2026-11-12'; ini int; BEGIN IF d < 0 OR d % 7 <> 0 THEN RETURN; END IF; ini := (ARRAY[9,14,11,16])[((d / 7) % 4) + 1]; IF extract(hour FROM agora) < ini OR extract(hour FROM agora) >= ini + 3 THEN RETURN; END IF; PERFORM public.run_oportunidades_varredura(); END; $$;

REVOKE ALL ON FUNCTION public.run_oportunidades_varredura_alternada() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.run_oportunidades_varredura_alternada() TO service_role;

SELECT cron.schedule('oportunidades-varredura', '7,22,37,52 * * * *', $$SELECT public.run_oportunidades_varredura_alternada();$$);

-- Conferência: as 2 linhas devem voltar ok = true.
SELECT 'funcao usa semana (% 7)' AS item, EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'run_oportunidades_varredura_alternada' AND pg_get_functiondef(oid) LIKE '%d % 7%') AS ok UNION ALL SELECT 'cron de 15 em 15 chamando a alternada', EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'oportunidades-varredura' AND schedule = '7,22,37,52 * * * *' AND command LIKE '%alternada%');
