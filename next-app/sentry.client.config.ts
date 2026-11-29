import * as Sentry from '@sentry/nextjs';
import { sentryBeforeSend } from '@/lib/sentry-helpers';

// Consentimento de cookies (LGPD): as MEDIÇÕES do Sentry — browserTracing
// (Web Vitals) e session replay — só ligam depois do aceite no banner de
// cookies. Leio o localStorage direto aqui (sem importar o módulo React) pra
// não acoplar; a chave é a mesma de lib/cookieConsent.ts. O report de ERRO
// segue SEMPRE (segurança/operação, não é analytics). Ao aceitar, o banner
// recarrega a página pra o Sentry reinicializar com as medições.
let medir = false;
try {
  medir = typeof localStorage !== 'undefined' && localStorage.getItem('cookie_consent_v1') === 'accepted';
} catch {
  medir = false;
}

Sentry.init({
  dsn:
    process.env.NEXT_PUBLIC_SENTRY_DSN ||
    'https://e19aa766953a6e70aeb09a52ea1046a7@o4511481806716928.ingest.us.sentry.io/4511482011189249',
  environment:
    typeof window !== 'undefined' &&
    /(?:^|\.)queroumacor\.com\.br$/i.test(window.location.hostname)
      ? 'production'
      : 'preview',
  replaysSessionSampleRate: 0.0,
  // Replay em erro é MEDIÇÃO → só com consentimento (senão 0).
  replaysOnErrorSampleRate: medir ? 1.0 : 0.0,
  beforeSend: sentryBeforeSend,
  // Integrações de MEDIÇÃO (Web Vitals + replay) só entram com consentimento.
  // Sem aceite, o Sentry fica só com o report de erro padrão.
  integrations: medir
    ? [
        // browserTracingIntegration auto-captura Web Vitals (LCP, INP, CLS,
        // FCP, TTFB) e route changes.
        Sentry.browserTracingIntegration(),
        // R-H4: replays com PII bloqueado por default. maskAllText mascara
        // qualquer texto na sessão; blockAllMedia esconde <img>/<video>/etc.
        Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true }),
      ]
    : [],
  // Web Vitals só com consentimento; sem aceite, 0 (nenhuma transação).
  tracesSampleRate: medir ? 1.0 : 0,
  tracePropagationTargets: [
    /^https:\/\/(?:.*\.)?queroumacor\.com\.br/,
    /^https:\/\/uwqebaqweehiljsqkifm\.supabase\.co/,
  ],
});
