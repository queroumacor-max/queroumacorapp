// lib/api/accessLog.ts — registro de acesso à aplicação (Marco Civil, Lei
// 12.965/2014, art. 15): IP + data/hora de cada login, guardado por 6 meses.
//
// Gravado no login (rota /api/auth/set-session-cookie) via service_role REST,
// porque `access_logs` tem RLS sem policy de INSERT (só service_role escreve).
// Espelha lib/api/audit.ts.
//
// Decisões:
//   - FAIL-OPEN SEMPRE: registrar acesso nunca pode quebrar o login. Erro
//     (config ausente, tabela ainda não migrada → 42P01/PGRST205, rede) vira
//     console.warn. Por isso o código pode subir ANTES do SQL sem quebrar
//     nada — só não registra até a tabela existir.
//   - Chamado por runAfterResponse (ctx.waitUntil): não atrasa a resposta do
//     login.
//   - IP: cf-connecting-ip (canonical no Cloudflare) → x-real-ip →
//     x-forwarded-for (1ª entrada), igual ao audit.

import { getServiceKey, getSupabaseUrl } from './security';

const TIMEOUT_MS = 5000;

/** IP + user-agent dos headers de borda. Exportado pra teste. */
export function extrairAcesso(headers: Headers): {
  ip: string | null;
  userAgent: string | null;
} {
  const cf = headers.get('cf-connecting-ip');
  const real = headers.get('x-real-ip');
  const xff = headers.get('x-forwarded-for');
  const ip =
    (cf && cf.trim()) ||
    (real && real.trim()) ||
    (xff && (xff.split(',')[0]?.trim() ?? null)) ||
    null;
  const ua = headers.get('user-agent');
  return { ip, userAgent: ua ? ua.slice(0, 500) : null };
}

/**
 * Grava um registro de acesso. `userId` é o dono do token já validado.
 * Best-effort: qualquer falha vira warn e retorna sem lançar.
 */
export async function registrarAcessoApp(opts: {
  userId: string | null;
  request: Request | { headers: Headers };
}): Promise<void> {
  try {
    const serviceKey = getServiceKey();
    if (!serviceKey) {
      console.warn('access-log: service key ausente, skip');
      return;
    }
    let supaUrl: string;
    try {
      supaUrl = getSupabaseUrl();
    } catch {
      console.warn('access-log: SUPABASE_URL ausente, skip');
      return;
    }

    const { ip, userAgent } = extrairAcesso(opts.request.headers);
    const payload = {
      user_id: opts.userId ?? null,
      ip_address: ip,
      user_agent: userAgent,
    };

    const r = await fetch(`${supaUrl}/rest/v1/access_logs`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) {
      // Tabela ainda não migrada (42P01/PGRST205) cai aqui — fail-open de
      // propósito: o login não depende deste registro.
      const txt = (await r.text().catch(() => '')).slice(0, 200);
      console.warn('access-log: insert falhou', r.status, txt);
    }
  } catch (e) {
    console.warn('access-log: exception', e instanceof Error ? e.message : e);
  }
}
