// cookieConsent — consentimento de cookies/medições (LGPD + ePrivacy).
//
// Decisão do usuário (29/11/2026, checklist de conformidade): analytics não
// pode disparar antes do aceite, e "Rejeitar" tem o MESMO destaque de
// "Aceitar". Aqui fica a fonte da verdade do consentimento; o banner
// (components/CookieConsent.tsx) coleta, e o sentry.client.config.ts lê pra
// só ligar tracing/replay (as medições) quando aceito.
//
// O cookie de SESSÃO do Supabase é essencial (login) → isento, sempre ligado.
// O que é gated aqui é só o NÃO-essencial (Web Vitals/tracing + session
// replay do Sentry). Report de ERRO/crash segue sempre (segurança/operação).
//
// Guardado no localStorage do aparelho (visitante anônimo não tem conta pra
// gravar em banco). Toda leitura/escrita é protegida (pode faltar em WebView/
// aba privada) — sem storage, nada de medição (fail-safe pro lado da privacidade).
import { useCallback, useSyncExternalStore } from 'react';

export type ConsentimentoCookies = 'accepted' | 'rejected';
const CHAVE = 'cookie_consent_v1';

const ouvintes = new Set<() => void>();
function notificar() {
  ouvintes.forEach((l) => l());
}

/** Lê o consentimento salvo. null = ainda não decidiu (mostra o banner). */
export function lerConsentimentoCookies(): ConsentimentoCookies | null {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(CHAVE) : null;
    return v === 'accepted' || v === 'rejected' ? v : null;
  } catch {
    return null;
  }
}

/** true só quando a pessoa ACEITOU — é o que libera analytics/medições. */
export function medicoesPermitidas(): boolean {
  return lerConsentimentoCookies() === 'accepted';
}

export function salvarConsentimentoCookies(v: ConsentimentoCookies): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CHAVE, v);
  } catch {
    // sem storage: não persiste; o banner reaparece, e medição fica OFF.
  }
  notificar();
}

/**
 * Estado do consentimento pra UI, seguro pra SSR (snapshot do servidor é null
 * → o banner não "pisca" no HTML e aparece só depois de montar, sem erro de
 * hidratação). `aceitar`/`rejeitar` gravam e notificam.
 */
export function useCookieConsent(): {
  estado: ConsentimentoCookies | null;
  aceitar: () => void;
  rejeitar: () => void;
} {
  const estado = useSyncExternalStore(
    (cb) => {
      ouvintes.add(cb);
      return () => ouvintes.delete(cb);
    },
    () => lerConsentimentoCookies(),
    () => null,
  );
  const aceitar = useCallback(() => salvarConsentimentoCookies('accepted'), []);
  const rejeitar = useCallback(() => salvarConsentimentoCookies('rejected'), []);
  return { estado, aceitar, rejeitar };
}
