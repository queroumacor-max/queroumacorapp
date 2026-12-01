-- 2026-12-01 — sobe o teto do bucket `posts` de 50 MB → 150 MB (pedido do
-- usuário: vídeo de 1 min de celular passa dos 50 MB). O cliente já valida
-- 150 MB por vídeo (MAX_VIDEO_BYTES em lib/services/posts.ts); sem subir o
-- bucket, o Supabase recusaria o upload mesmo assim.
--
-- ATENÇÃO (painel, não SQL): o Storage tem um TETO GLOBAL de upload
-- (Project → Storage → Settings → "Upload file size limit"). O
-- file_size_limit do bucket não pode passar dele. Se o global estiver em
-- 50 MB, suba pra >= 150 MB lá também, senão este UPDATE não adianta.

update storage.buckets
set file_size_limit = 157286400   -- 150 * 1024 * 1024
where id = 'posts';

-- Conferência: deve voltar uma linha com limite_mb = 150.
select id, round(file_size_limit / 1024.0 / 1024.0) as limite_mb
from storage.buckets
where id = 'posts';
