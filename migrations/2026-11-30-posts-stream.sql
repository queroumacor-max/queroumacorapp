-- 2026-11-30 — Cloudflare Stream: colunas pra transcodar vídeo pra H.264.
--
-- Motivo: vídeo de iPhone grava em HEVC/H.265, que a WebView do Android não
-- decodifica — fica invisível pra maioria (ver CLAUDE.md "VÍDEO DO FEED").
-- O Stream transcoda pra H.264; guardamos aqui o uid e a URL do MP4 pronto.
--
-- SEGURO rodar antes OU depois do deploy: o código tolera as colunas ausentes
-- (ingestão vira no-op; o feed usa o media_url original). Idempotente.

ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS stream_uid text;
ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS stream_status text;  -- 'pending' | 'ready' | 'error'
ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS stream_url text;     -- MP4 H.264 pronto (playback)

-- Webhook acha o post pelo uid; índice único (um uid por post).
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_stream_uid
  ON public.posts (stream_uid) WHERE stream_uid IS NOT NULL;

-- Mutirão: achar vídeos aprovados sem stream, e reconciliar os pendentes.
CREATE INDEX IF NOT EXISTS idx_posts_video_sem_stream
  ON public.posts (created_at DESC)
  WHERE media_type = 'video' AND stream_uid IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_posts_stream_pending
  ON public.posts (stream_uid) WHERE stream_status = 'pending';

-- ── Conferência (deve voltar 3 linhas, todas ok=true) ──
SELECT 'coluna stream_uid'   AS item, EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='posts' AND column_name='stream_uid')   AS ok
UNION ALL
SELECT 'coluna stream_status', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='posts' AND column_name='stream_status')
UNION ALL
SELECT 'coluna stream_url',    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='posts' AND column_name='stream_url');
