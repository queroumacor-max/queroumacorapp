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
// 1 ano. O consentimento tem que SOBREVIVER ao app ser morto/reaberto, senão o
// banner reaparece a cada abertura — o que a LGPD não permite (aceitou, vale).
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const ouvintes = new Set<() => void>();
function notificar() {
  ouvintes.forEach((l) => l());
}

// Por que cookie E localStorage (01/12/2026, relato do usuário: o banner
// voltava toda vez que o app abria): no WebView empacotado o `localStorage` é
// APAGADO entre aberturas (foi por isso que a sessão do Supabase teve que ir
// pra cookie também — `hybridAuthStorage`). Gravando só em localStorage, o
// consentimento sumia e o banner reaparecia. O cookie durável sobrevive; o
// localStorage fica como espelho (navegador/aba privada onde o cookie possa
// faltar). Lê os dois, grava os dois. Mesmo padrão/atributos do cookie de
// sessão (sessionStorageHybrid.ts).
function lerCookie(nome: string): string | null {
  try {
    if (typeof document === 'undefined') return null;
    for (const part of document.cookie.split('; ')) {
      const eq = part.indexOf('=');
      if (eq > 0 && part.slice(0, eq) === nome) return decodeURIComponent(part.slice(eq + 1));
    }
  } catch {
    /* sem document/cookie */
  }
  return null;
}

function gravarCookie(nome: string, valor: string): void {
  try {
    if (typeof document === 'undefined') return;
    const secure =
      typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${nome}=${encodeURIComponent(valor)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  } catch {
    /* best-effort */
  }
}

/** Lê o consentimento salvo. null = ainda não decidiu (mostra o banner). */
export function lerConsentimentoCookies(): ConsentimentoCookies | null {
  // Cookie primeiro (durável no WebView); localStorage como espelho.
  const doCookie = lerCookie(CHAVE);
  if (doCookie === 'accepted' || doCookie === 'rejected') return doCookie;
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
  gravarCookie(CHAVE, v);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CHAVE, v);
  } catch {
    // sem localStorage: o cookie acima já persiste; não é problema.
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
