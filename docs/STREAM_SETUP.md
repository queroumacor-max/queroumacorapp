# Cloudflare Stream — transcode de vídeo pra H.264 (conserto do HEVC)

**Problema:** vídeo gravado em iPhone sai em HEVC/H.265. A WebView do Android
não decodifica H.265 → o vídeo fica invisível pra quem assiste no Android
(`/admin/errors` → `video-fail` → `media error code 3/4`). Confirmado em
2026-11-30 com os vídeos do @luisaraujo.

**Solução:** o Cloudflare Stream recebe o vídeo, transcoda pra **H.264** e serve
um MP4 que toca em qualquer lugar (inclusive Android). O código já está pronto,
porém **DESLIGADO até as envs abaixo existirem** — com elas ausentes, nada muda
(o feed segue servindo o `media_url` original).

> Custo (nov/2026): **US$ 5 / 1.000 min armazenados por mês** + **US$ 1 / 1.000
> min entregues**. Ingest e encoding são grátis. ~500 vídeos de 1 min ≈ US$ 2,50/mês
> de storage + a entrega conforme a audiência.

## Passos pra ativar (você, no painel/CLI)

1. **Ativar o Stream** na conta Cloudflare (Dashboard → Stream → ativar / adicionar
   o plano). Anote o **Account ID**.
2. **Criar um API Token** (My Profile → API Tokens → Create) com a permissão
   **Account → Stream → Edit**. Guarde o token (só aparece uma vez).
3. **Setar as envs no Worker de produção** (`queroumacor-next-production`) — e no
   preview, se quiser testar lá:
   - `CF_STREAM_ACCOUNT_ID` = o Account ID
   - `CF_STREAM_API_TOKEN` = o token (secret)
   - `CF_STREAM_WEBHOOK_SECRET` = (sai do passo 4; secret)
   Fazer deploy depois de setar.
4. **Registrar o webhook** (uma vez; só UM webhook por conta é permitido). Rode,
   trocando `<ACCT>` e `<TOKEN>`:
   ```
   curl -X PUT "https://api.cloudflare.com/client/v4/accounts/<ACCT>/stream/webhook" \
     -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
     --data '{"notificationUrl":"https://queroumacor.com.br/api/stream/webhook"}'
   ```
   A resposta traz `result.secret` → esse é o `CF_STREAM_WEBHOOK_SECRET` (passo 3).
5. **WAF skip** pro path do webhook, como já existe pro `/api/billing/webhook`:
   liberar `/api/stream/webhook` no bot-management (senão a Cloudflare bloqueia a
   própria notificação).
6. **Rodar o SQL** `migrations/2026-11-30-posts-stream.sql` (colunas `stream_uid`,
   `stream_status`, `stream_url` + índices). Pode rodar antes ou depois do deploy.

## Como funciona depois de ligado

- **Vídeo novo:** ao ser aprovado (`/api/posts/approve`), o servidor manda a cópia
  pública pro Stream e grava `stream_uid` + `stream_status='pending'`. Quando o
  Stream termina, chama o webhook → grava `stream_url` (MP4 H.264) +
  `stream_status='ready'`. O feed passa a servir o H.264.
- **Vídeos já postados (o mutirão):** chamar o backfill, que ingere os vídeos sem
  stream e reconcilia os pendentes (processa `?limit`, máx 50, por chamada):
  ```
  curl -X POST "https://queroumacor.com.br/api/admin/stream-backfill?limit=25" \
    -H "x-internal-secret: <PUSH_INTERNAL_SECRET>"
  ```
  Repetir até `ingeridos` e `restamPendentes` zerarem. (Opcional: agendar por
  pg_cron, igual ao `posts-sweep-pending`.) **O Luís NÃO precisa reenviar nada** —
  o arquivo original dele continua no storage; o mutirão pega de lá.

- **Testar/consertar UM vídeo pelo link** (antes de rodar o acervo inteiro — 1
  vídeo fica dentro dos 100 min grátis, não custa nada): pegue o UUID do link
  `?post=<uuid>` e chame com `?postId=`:
  ```
  curl -X POST "https://queroumacor.com.br/api/admin/stream-backfill?postId=<UUID>" \
    -H "x-internal-secret: <PUSH_INTERNAL_SECRET>"
  ```
  1ª chamada ingere (`acao:"ingerido", status:"pending"`). Espere ~1 min e chame
  de novo o MESMO postId: quando o MP4 H.264 ficar pronto vem
  `acao:"ja_pronto", status:"ready"` e o feed passa a servir o H.264 (toca no
  Android). O webhook também promove sozinho; a 2ª chamada é só pra conferir na
  hora.

## Limites / a validar no 1º teste

- Os formatos da API do Stream aqui foram confirmados por doc/busca, não contra a
  conta real (o ambiente de build não alcança a Cloudflare). Validar o 1º vídeo
  ponta a ponta: aprovar → webhook → `stream_url` gravado → tocar no Android.
- O MP4 de download é gerado async; se no webhook ele ainda não estiver pronto, o
  post fica `pending` e o backfill promove pra `ready` na próxima passada.
- Playback via `<video>` com o MP4 (sem hls.js). Se um dia quiser adaptativo,
  trocar pra HLS/iframe do Stream é um passo à parte.
