// CookieConsent — banner de consentimento de cookies/medições (LGPD).
//
// Aparece quando a pessoa ainda não decidiu (estado null). "Aceitar" e
// "Rejeitar" têm o MESMO destaque (exigência: rejeitar não pode ser mais
// difícil que aceitar). Enquanto não aceita, as medições do Sentry ficam
// desligadas (ver sentry.client.config.ts). Ao ACEITAR, recarrega a página
// pra o Sentry reinicializar já com as medições ligadas.
//
// Cobre todas as telas (montado no app/layout.tsx), inclusive /login e /signup,
// onde o Sentry também carregaria.
'use client';

import Link from 'next/link';
import { useCookieConsent } from '@/lib/cookieConsent';

export function CookieConsent() {
  const { estado, aceitar, rejeitar } = useCookieConsent();

  // Já decidiu (ou ainda lendo o storage no 1º render do cliente = null no
  // servidor): useSyncExternalStore devolve null no SSR e o valor real após
  // montar, então o banner só surge pra quem de fato não decidiu.
  if (estado !== null) return null;

  const btn: React.CSSProperties = {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    fontWeight: 700,
    fontSize: 14,
    cursor: 'pointer',
    border: '1.5px solid var(--color-ink)',
  };

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label="Aviso de cookies"
      style={{
        position: 'fixed',
        left: 12,
        right: 12,
        bottom: 'max(12px, env(safe-area-inset-bottom))',
        zIndex: 2100, // acima da BottomNav (300) e sheets (1000/1100)
        background: 'var(--color-white)',
        border: '1px solid var(--color-border)',
        borderRadius: 16,
        boxShadow: '0 8px 30px rgba(0,0,0,.18)',
        padding: 16,
        maxWidth: 560,
        margin: '0 auto',
      }}
    >
      <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--color-ink)', marginBottom: 12 }}>
        🍪 Usamos uma <b>medição de uso</b> pra melhorar o app (desempenho e erros).
        Ela só liga se você aceitar. O cookie de <b>login</b> é essencial e
        sempre fica ativo.{' '}
        <Link href="/info/privacidade" style={{ color: 'var(--color-p1)', textDecoration: 'underline' }}>
          Política de Privacidade
        </Link>
        .
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button
          type="button"
          onClick={rejeitar}
          style={{ ...btn, background: 'var(--color-white)', color: 'var(--color-ink)' }}
        >
          Rejeitar
        </button>
        <button
          type="button"
          onClick={() => {
            aceitar();
            // Recarrega pra o Sentry reinicializar com as medições ligadas.
            try { window.location.reload(); } catch { /* noop */ }
          }}
          style={{ ...btn, background: 'var(--color-ink)', color: 'var(--color-white-fixed, #fff)' }}
        >
          Aceitar
        </button>
      </div>
    </div>
  );
}
