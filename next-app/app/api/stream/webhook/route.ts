// app/api/stream/webhook/route.ts — o Cloudflare Stream avisa aqui quando um
// vídeo termina de transcodar. A gente confere o MP4 H.264 e grava stream_url
// no post (daí o feed passa a servir o H.264, que toca no Android).
//
// Autenticação: header `Webhook-Signature: time=...,sig1=<hmac-sha256>` com o
// `CF_STREAM_WEBHOOK_SECRET` (devolvido pelo Cloudflare ao registrar o webhook;
// ver docs/STREAM_SETUP.md). Corpo verificado byte a byte.
//
// WAF: este path precisa de skip no Cloudflare (como /api/billing/webhook) pra
// o bot-management não bloquear o Stream.

import { type NextRequest } from 'next/server';
import { getRuntimeEnv } from '@/lib/api/env';
import { jsonResponse } from '@/lib/api/security';
import { isStreamEnabled, verifyStreamSignature, processarVideoPronto } from '@/lib/api/_services/stream';

export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<Response> {
  if (!isStreamEnabled()) return jsonResponse({ ok: false, error: 'desativado' }, 503);
  const secret = getRuntimeEnv('CF_STREAM_WEBHOOK_SECRET');
  // Corpo CRU: a assinatura é sobre os bytes exatos; não dá pra re-serializar.
  const raw = await request.text();
  const ok = await verifyStreamSignature(request.headers.get('Webhook-Signature'), raw, secret);
  if (!ok) return jsonResponse({ ok: false, error: 'assinatura inválida' }, 401);

  let body: { uid?: string } | null = null;
  try {
    body = JSON.parse(raw) as { uid?: string };
  } catch {
    return jsonResponse({ ok: true }); // corpo inesperado: reconhece e ignora
  }
  const uid = body?.uid;
  if (!uid) return jsonResponse({ ok: true });

  try {
    await processarVideoPronto(uid);
  } catch (e) {
    // Falha transitória: responde 200 mesmo assim (o mutirão reconcilia os
    // pendentes depois). Repetir pela Cloudflare só pra isto não ajuda.
    console.warn('[stream-webhook] erro ao processar', uid, e instanceof Error ? e.message : e);
  }
  return jsonResponse({ ok: true });
}
