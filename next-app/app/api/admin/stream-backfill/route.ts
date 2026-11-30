// app/api/admin/stream-backfill/route.ts — MUTIRÃO do Cloudflare Stream.
//
// (1) ingere vídeos JÁ postados que ainda não têm stream_uid (os HEVC do
//     Luís e cia. que hoje não tocam no Android) e (2) reconcilia os que
//     estão `pending` (promove a `ready` quando o MP4 H.264 fica pronto).
// O webhook cobre o fluxo normal dos vídeos novos; este endpoint é pra rodar
// o acervo antigo e cobrir webhooks perdidos.
//
// Autenticação: header `x-internal-secret` = `PUSH_INTERNAL_SECRET` (mesmo
// padrão do /api/posts/sweep-pending). Dá pra chamar por pg_cron (igual ao
// posts-sweep) ou por curl com o segredo. Processa `?limit` por vez (máx 50)
// pra não estourar tempo/subrequisições do Worker — chamar de novo pra seguir.

import { type NextRequest } from 'next/server';
import { getRuntimeEnv } from '@/lib/api/env';
import {
  checkRateLimit,
  getClientIp,
  jsonResponse,
  rateLimitResponse,
} from '@/lib/api/security';
import { safeEqual } from '@/lib/api/_services/whatsapp';
import { backfillStream, streamParaUmPost, isStreamEnabled } from '@/lib/api/_services/stream';

export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<Response> {
  if (!isStreamEnabled()) return jsonResponse({ ok: false, error: 'stream desativado' }, 503);
  const segredo = getRuntimeEnv('PUSH_INTERNAL_SECRET');
  if (!segredo) return jsonResponse({ ok: false, error: 'desativado' }, 503);
  const enviado = request.headers.get('x-internal-secret') || '';
  if (!enviado || !safeEqual(enviado, segredo)) {
    return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  }

  const rl = await checkRateLimit({
    userId: `ip:${getClientIp(request)}`,
    endpoint: 'stream-backfill',
    limit: 6,
  });
  if (!rl.allowed) return rateLimitResponse(rl);

  const url = new URL(request.url);

  // Conserto de UM post pelo id (o UUID do link ?post=<uuid>): pra testar um
  // vídeo antes de rodar o acervo inteiro. Ex.: ?postId=7c5109ac-...
  const postId = url.searchParams.get('postId');
  if (postId) {
    try {
      const r = await streamParaUmPost(postId);
      console.log('[stream-backfill] post', postId, JSON.stringify(r));
      return jsonResponse({ ok: true, postId, ...r });
    } catch (e) {
      console.warn('[stream-backfill] erro post', e instanceof Error ? e.message : e);
      return jsonResponse({ ok: false, error: 'erro interno' }, 500);
    }
  }

  const limiteParam = Number(url.searchParams.get('limit'));
  const limite = Number.isFinite(limiteParam) && limiteParam > 0 ? Math.min(limiteParam, 50) : 10;

  // ?userId=<uuid> limita o mutirão a um pintor só (conserta o acervo dele sem
  // transcodar o de todo mundo). Só aceita formato UUID; qualquer outra coisa
  // é ignorada (roda o acervo inteiro), nunca vira filtro malformado.
  const userIdParam = url.searchParams.get('userId');
  const userId = userIdParam && /^[0-9a-f-]{32,36}$/i.test(userIdParam) ? userIdParam : undefined;

  try {
    const r = await backfillStream(limite, userId);
    console.log('[stream-backfill]', userId ? `user=${userId}` : 'geral', JSON.stringify(r));
    return jsonResponse({ ok: true, ...(userId ? { userId } : {}), ...r });
  } catch (e) {
    console.warn('[stream-backfill] erro', e instanceof Error ? e.message : e);
    return jsonResponse({ ok: false, error: 'erro interno' }, 500);
  }
}
