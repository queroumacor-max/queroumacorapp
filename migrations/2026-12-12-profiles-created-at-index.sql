-- Lentidão ao abrir /search e nas sugestões do feed.
-- fetchSuggestedProfiles (profiles_public ORDER BY created_at DESC LIMIT 18) e
-- a RPC suggest_to_follow ordenam profiles por created_at. profiles só tinha
-- índice de avatar-hash e o GIN de busca; ordenar por created_at = Seq Scan +
-- Sort da tabela inteira a cada abertura da busca, pior conforme a base cresce.
-- CONCURRENTLY: não trava a tabela (roda fora de transação; rodar sozinho no
-- SQL Editor). Não toca em nenhum dado — só cria o índice.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_profiles_created_at
  ON public.profiles (created_at DESC);

-- Conferência (deve listar o índice novo):
-- SELECT indexname FROM pg_indexes
-- WHERE tablename = 'profiles' AND indexname = 'idx_profiles_created_at';
