// stream.ts — integração com o Cloudflare Stream pra transcodar vídeo pra
// H.264 (o conserto de raiz do HEVC de iPhone que não toca no Android;
// 2026-11-30, @luisaraujo). DESLIGADO por padrão: tudo aqui é no-op enquanto
// as envs do Stream não existirem, então produção não muda até o usuário
// ativar a conta + setar os secrets. Ver docs/STREAM_SETUP.md.
//
// Fluxo:
//   1. vídeo aprovado → `iniciarStreamParaPost` manda a CÓPIA pública do
//      vídeo pro Stream (`/copy` a partir da URL) e grava `stream_uid` +
//      `stream_status='pending'`; já pede o MP4 de download.
//   2. quando o Stream termina de transcodar, chama nosso webhook
//      (`/api/stream/webhook`, assinado) → `processarVideoPronto` confere o
//      MP4 H.264 e grava `stream_url` + `stream_status='ready'`.
//   3. o feed passa a servir o `stream_url` (H.264, toca no Android); quem
//      ainda está `pending`/sem stream cai no `media_url` original.
//   4. `/api/admin/stream-backfill` roda o MUTIRÃO dos vídeos já postados
//      (ingere os que não têm stream + reconcilia os `pending`).
//
// Por que MP4 de download e não HLS: o player do feed é um <video> simples;
// o MP4 (H.264) toca nele em qualquer lugar, inclusive a WebView do Android,
// sem precisar de hls.js. (Formatos confirmados contra a doc da Cloudflare
// por busca em 2026-11-30; validar no 1º teste com a conta real.)

import { getRuntimeEnv } from '../env';
import { getServiceKey, getSupabaseUrl } from '../security';

const CF_TIMEOUT_MS = 15000;
const SUPA_TIMEOUT_MS = 10000;

// ─── Config / gate ────────────────────────────────────────────────────────

export interface StreamConfig {
  accountId: string;
  token: string;
}

export function streamConfig(): StreamConfig | null {
  const accountId = getRuntimeEnv('CF_STREAM_ACCOUNT_ID');
  const token = getRuntimeEnv('CF_STREAM_API_TOKEN');
  if (!accountId || !token) return null;
  return { accountId, token };
}

export function isStreamEnabled(): boolean {
  return streamConfig() !== null;
}

function cfBase(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/stream`;
}

function cfHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

// ─── Funções puras (testáveis sem rede) ─────────────────────────────────────

export type StreamStatus = 'pending' | 'ready' | 'error';

/** Mapeia o `status.state` do Cloudflare pro nosso campo. */
export function mapStreamState(state: string | null | undefined): StreamStatus {
  if (state === 'ready') return 'ready';
  if (state === 'error') return 'error';
  // pendingupload, downloading, queued, inprogress, ou desconhecido
  return 'pending';
}

/** Host do customer subdomain a partir da URL HLS do Stream. */
export function customerHostDeHls(hls: string | null | undefined): string | null {
  if (!hls) return null;
  try {
    const u = new URL(hls);
    if (!/\.cloudflarestream\.com$/.test(u.host)) return null;
    return u.host;
  } catch {
    return null;
  }
}

/** URL determinística do MP4 H.264 de download. */
export function mp4UrlDe(customerHost: string, uid: string): string {
  return `https://${customerHost}/${uid}/downloads/default.mp4`;
}

export interface WebhookSig {
  time: number;
  sig: string;
}

/** Lê o header `Webhook-Signature: time=...,sig1=<hex>`. */
export function parseWebhookSignature(header: string | null): WebhookSig | null {
  if (!header) return null;
  let time = NaN;
  let sig = '';
  for (const part of header.split(',')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === 'time') time = parseInt(v, 10);
    else if (k === 'sig1') sig = v;
  }
  if (!Number.isFinite(time) || !sig) return null;
  return { time, sig };
}

function hexEqualsConstTime(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/**
 * Verifica a assinatura do webhook do Stream: HMAC-SHA256 de `<time>.<body>`
 * com o secret, comparação em tempo constante, e rejeita timestamp velho.
 * O `rawBody` tem que ser o corpo EXATO (byte a byte) recebido.
 */
export async function verifyStreamSignature(
  header: string | null,
  rawBody: string,
  secret: string | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
  tolSec = 300,
): Promise<boolean> {
  try {
    if (!secret) return false;
    const parsed = parseWebhookSignature(header);
    if (!parsed) return false;
    if (Math.abs(nowSec - parsed.time) > tolSec) return false;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${parsed.time}.${rawBody}`));
    const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return hexEqualsConstTime(hex, parsed.sig.toLowerCase());
  } catch {
    return false;
  }
}

// ─── Chamadas ao Cloudflare Stream (best-effort, nunca lançam) ──────────────

export interface CopyResult {
  uid: string;
  status: StreamStatus;
  hls: string | null;
}

/** POST /copy — manda o Stream buscar o vídeo pela URL pública e transcodar. */
export async function copiarParaStream(sourceUrl: string, nome?: string): Promise<CopyResult | null> {
  const cfg = streamConfig();
  if (!cfg) return null;
  try {
    const r = await fetch(`${cfBase(cfg.accountId)}/copy`, {
      method: 'POST',
      headers: cfHeaders(cfg.token),
      body: JSON.stringify({ url: sourceUrl, meta: nome ? { name: nome } : undefined }),
      signal: AbortSignal.timeout(CF_TIMEOUT_MS),
    });
    const data = (await r.json().catch(() => null)) as {
      success?: boolean;
      result?: { uid?: string; status?: { state?: string }; playback?: { hls?: string } };
      errors?: unknown;
    } | null;
    if (!r.ok || !data?.success || !data.result?.uid) {
      console.warn('[stream] copy falhou', r.status, JSON.stringify(data?.errors ?? data));
      return null;
    }
    return {
      uid: data.result.uid,
      status: mapStreamState(data.result.status?.state),
      hls: data.result.playback?.hls ?? null,
    };
  } catch (e) {
    console.warn('[stream] copy erro', e instanceof Error ? e.message : e);
    return null;
  }
}

/** POST /{uid}/downloads — pede a geração do MP4 H.264 (idempotente). */
export async function habilitarDownloads(uid: string): Promise<void> {
  const cfg = streamConfig();
  if (!cfg) return;
  try {
    await fetch(`${cfBase(cfg.accountId)}/${uid}/downloads`, {
      method: 'POST',
      headers: cfHeaders(cfg.token),
      signal: AbortSignal.timeout(CF_TIMEOUT_MS),
    });
  } catch (e) {
    console.warn('[stream] downloads erro', e instanceof Error ? e.message : e);
  }
}

export interface DownloadInfo {
  status: string | null; // 'inprogress' | 'ready'
  url: string | null;
}

/** GET /{uid}/downloads — estado do MP4 de download. */
export async function consultarDownloads(uid: string): Promise<DownloadInfo | null> {
  const cfg = streamConfig();
  if (!cfg) return null;
  try {
    const r = await fetch(`${cfBase(cfg.accountId)}/${uid}/downloads`, {
      headers: cfHeaders(cfg.token),
      signal: AbortSignal.timeout(CF_TIMEOUT_MS),
    });
    const data = (await r.json().catch(() => null)) as {
      success?: boolean;
      result?: { default?: { status?: string; url?: string } };
    } | null;
    if (!r.ok || !data?.success) return null;
    return {
      status: data.result?.default?.status ?? null,
      url: data.result?.default?.url ?? null,
    };
  } catch {
    return null;
  }
}

export interface VideoInfo {
  state: StreamStatus;
  hls: string | null;
}

/** GET /{uid} — estado do vídeo (transcodagem). */
export async function consultarVideo(uid: string): Promise<VideoInfo | null> {
  const cfg = streamConfig();
  if (!cfg) return null;
  try {
    const r = await fetch(`${cfBase(cfg.accountId)}/${uid}`, {
      headers: cfHeaders(cfg.token),
      signal: AbortSignal.timeout(CF_TIMEOUT_MS),
    });
    const data = (await r.json().catch(() => null)) as {
      success?: boolean;
      result?: { status?: { state?: string }; playback?: { hls?: string } };
    } | null;
    if (!r.ok || !data?.success || !data.result) return null;
    return {
      state: mapStreamState(data.result.status?.state),
      hls: data.result.playback?.hls ?? null,
    };
  } catch {
    return null;
  }
}

// ─── Gravação no Supabase (service role) ────────────────────────────────────

function supaBase(): string {
  return getSupabaseUrl().replace(/\/$/, '');
}

function supaHeaders(): Record<string, string> | null {
  const k = getServiceKey();
  if (!k) return null;
  return { apikey: k, Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' };
}

async function patchPosts(filtro: string, body: Record<string, unknown>): Promise<boolean> {
  const h = supaHeaders();
  if (!h) return false;
  try {
    const r = await fetch(`${supaBase()}/rest/v1/posts?${filtro}`, {
      method: 'PATCH',
      headers: { ...h, Prefer: 'return=minimal' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUPA_TIMEOUT_MS),
    });
    // 42703 (coluna ausente) = SQL ainda não rodou: trata como no-op, não quebra.
    return r.ok;
  } catch {
    return false;
  }
}

async function selectPosts(query: string): Promise<Array<Record<string, unknown>>> {
  const h = supaHeaders();
  if (!h) return [];
  try {
    const r = await fetch(`${supaBase()}/rest/v1/posts?${query}`, {
      headers: h,
      signal: AbortSignal.timeout(SUPA_TIMEOUT_MS),
    });
    if (!r.ok) return [];
    return (await r.json().catch(() => [])) as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
}

// ─── Orquestração ───────────────────────────────────────────────────────────

/**
 * Manda o vídeo de um post pro Stream e grava stream_uid + pending. Best-effort:
 * desligado ou falha → não grava nada e NUNCA lança (não derruba a aprovação).
 */
export async function iniciarStreamParaPost(args: {
  postId: string;
  sourceUrl: string;
  nome?: string;
}): Promise<boolean> {
  if (!isStreamEnabled()) return false;
  const copia = await copiarParaStream(args.sourceUrl, args.nome ?? args.postId);
  if (!copia) return false;
  const ok = await patchPosts(`id=eq.${encodeURIComponent(args.postId)}`, {
    stream_uid: copia.uid,
    stream_status: 'pending',
  });
  // Já pede o MP4 (gera em paralelo com a transcodagem).
  await habilitarDownloads(copia.uid);
  return ok;
}

/**
 * Confere um vídeo que (provavelmente) ficou pronto e grava stream_url quando
 * o MP4 H.264 está disponível. Chamado pelo webhook e pelo mutirão.
 */
export async function processarVideoPronto(uid: string): Promise<StreamStatus> {
  const info = await consultarVideo(uid);
  if (info?.state === 'error') {
    await patchPosts(`stream_uid=eq.${encodeURIComponent(uid)}`, { stream_status: 'error' });
    return 'error';
  }
  // Garante que o MP4 foi solicitado e vê se já está pronto.
  await habilitarDownloads(uid);
  const dl = await consultarDownloads(uid);
  if (dl?.status === 'ready' && dl.url) {
    await patchPosts(`stream_uid=eq.${encodeURIComponent(uid)}`, {
      stream_status: 'ready',
      stream_url: dl.url,
    });
    return 'ready';
  }
  // Vídeo pronto mas MP4 ainda gerando (ou vice-versa): fica pending, o
  // mutirão reconcilia depois.
  return 'pending';
}

/** Heurística leve de "é vídeo" por extensão da URL (cobre post legado sem media_type). */
function urlPareceVideo(url: string | null): boolean {
  return !!url && /\.(mp4|mov|webm|m4v|qt)(\?|#|$)/i.test(url);
}

export interface PostStreamResult {
  encontrado: boolean;
  acao: 'ingerido' | 'reconciliado' | 'ja_pronto' | 'erro' | 'nao_e_video' | 'sem_url' | 'nenhuma';
  status: StreamStatus | null;
  stream_url?: string | null;
}

/**
 * Conserta UM post pelo id (o UUID do link `?post=<uuid>`). Usado pra testar/
 * validar um vídeo específico (ex.: os do @luisaraujo) sem rodar o acervo todo.
 * - sem stream_uid + é vídeo → ingere (fica `pending`; chamar de novo em ~1min
 *   ou deixar o webhook promover a `ready`);
 * - já tem stream_uid → reconcilia (promove a `ready` se o MP4 H.264 ficou pronto).
 * Não filtra por status, então funciona em qualquer post que você colar.
 */
export async function streamParaUmPost(postId: string): Promise<PostStreamResult> {
  if (!isStreamEnabled()) return { encontrado: false, acao: 'nenhuma', status: null };
  const rows = await selectPosts(
    `select=id,media_url,media_type,stream_uid,stream_status,stream_url&id=eq.${encodeURIComponent(postId)}&limit=1`,
  );
  const p = rows[0];
  if (!p) return { encontrado: false, acao: 'nenhuma', status: null };

  const mediaType = typeof p.media_type === 'string' ? p.media_type : null;
  const url = typeof p.media_url === 'string' ? p.media_url : null;
  const uid = typeof p.stream_uid === 'string' ? p.stream_uid : null;

  if (uid) {
    const st = await processarVideoPronto(uid);
    return {
      encontrado: true,
      acao: st === 'ready' ? 'ja_pronto' : st === 'error' ? 'erro' : 'reconciliado',
      status: st,
    };
  }
  if (mediaType !== 'video' && !urlPareceVideo(url)) {
    return { encontrado: true, acao: 'nao_e_video', status: null };
  }
  if (!url) return { encontrado: true, acao: 'sem_url', status: null };

  const ok = await iniciarStreamParaPost({ postId, sourceUrl: url });
  return { encontrado: true, acao: ok ? 'ingerido' : 'erro', status: ok ? 'pending' : null };
}

export interface BackfillResult {
  ingeridos: number;
  reconciliados: number;
  prontos: number;
  restamPendentes: number;
}

/**
 * Mutirão: (1) ingere vídeos já postados que ainda não têm stream_uid;
 * (2) reconcilia os que estão `pending` (promove a `ready` quando o MP4 fica
 * pronto). Processa no máximo `limite` de cada, em série (sem rajada).
 * `userId` (opcional) limita TUDO a um pintor só — pra consertar o acervo de
 * um usuário específico (ex.: o Luís) sem transcodar o acervo inteiro.
 */
export async function backfillStream(limite = 10, userId?: string): Promise<BackfillResult> {
  const out: BackfillResult = { ingeridos: 0, reconciliados: 0, prontos: 0, restamPendentes: 0 };
  if (!isStreamEnabled()) return out;

  const filtroUser = userId ? `&user_id=eq.${encodeURIComponent(userId)}` : '';

  // (1) Ingerir: vídeos aprovados, não apagados, sem stream_uid.
  const novos = await selectPosts(
    `select=id,media_url&media_type=eq.video&stream_uid=is.null&deleted_at=is.null&status=eq.approved&media_url=not.is.null${filtroUser}&order=created_at.desc&limit=${limite}`,
  );
  for (const p of novos) {
    const id = typeof p.id === 'string' ? p.id : null;
    const url = typeof p.media_url === 'string' ? p.media_url : null;
    if (!id || !url) continue;
    const ok = await iniciarStreamParaPost({ postId: id, sourceUrl: url });
    if (ok) out.ingeridos++;
  }

  // (2) Reconciliar os pendentes.
  const pendentes = await selectPosts(
    `select=stream_uid&stream_status=eq.pending&stream_uid=not.is.null${filtroUser}&limit=${limite}`,
  );
  for (const p of pendentes) {
    const uid = typeof p.stream_uid === 'string' ? p.stream_uid : null;
    if (!uid) continue;
    out.reconciliados++;
    const st = await processarVideoPronto(uid);
    if (st === 'ready') out.prontos++;
    else if (st === 'pending') out.restamPendentes++;
  }

  return out;
}
