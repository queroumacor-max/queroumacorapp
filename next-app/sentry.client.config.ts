import * as Sentry from '@sentry/nextjs';
import { sentryBeforeSend } from '@/lib/sentry-helpers';

// Consentimento de cookies (LGPD): as MEDIÇÕES do Sentry — browserTracing
// (Web Vitals) e session replay — só ligam depois do aceite no banner de
// cookies. Leio o localStorage direto aqui (sem importar o módulo React) pra
// não acoplar; a chave é a mesma de lib/cookieConsent.ts. O report de ERRO
// segue SEMPRE (segurança/operação, não é analytics).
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
  beforeSend: sentryBeforeSend,
  // SEM consentimento, tracing/replay DESLIGADOS em DOIS níveis:
  //  (1) taxas em 0 → nenhuma transação/replay amostrado;
  //  (2) integrações REMOVIDAS dos defaults (abaixo).
  // Só a taxa não bastava, e `integrations: []` TAMBÉM não: o @sentry/nextjs
  // injeta browserTracing como integração DEFAULT, e o @sentry/core MESCLA um
  // array com os defaults ([...defaults, ...userIntegrations]) — então array
  // vazio deixava o browserTracing ativo mesmo sem aceite (achado P1 do Codex,
  // 29/11). A forma FUNÇÃO abaixo SUBSTITUI os defaults, aí dá pra filtrar.
  tracesSampleRate: medir ? 1.0 : 0,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: medir ? 1.0 : 0,
  integrations: (defaults) => {
    // Tira tracing+replay dos defaults SEMPRE; reinclui só com consentimento.
    // Filtro por nome ('BrowserTracing'/'Replay') + as taxas 0 acima = dupla
    // garantia (se um nome mudar entre versões do SDK, a taxa 0 ainda barra).
    const base = defaults.filter(
      (i) => i.name !== 'BrowserTracing' && i.name !== 'Replay',
    );
    if (!medir) return base;
    return [
      ...base,
      Sentry.browserTracingIntegration(),
      // R-H4: replay com PII bloqueado por default.
      Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true }),
    ];
  },
  tracePropagationTargets: [
    /^https:\/\/(?:.*\.)?queroumacor\.com\.br/,
    /^https:\/\/uwqebaqweehiljsqkifm\.supabase\.co/,
  ],
});
