// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  lerConsentimentoCookies,
  medicoesPermitidas,
  salvarConsentimentoCookies,
} from '@/lib/cookieConsent';

describe('cookieConsent — gate de medições (LGPD)', () => {
  beforeEach(() => {
    try { localStorage.clear(); } catch { /* noop */ }
  });

  it('começa indeciso (null) e medições OFF', () => {
    expect(lerConsentimentoCookies()).toBeNull();
    expect(medicoesPermitidas()).toBe(false);
  });

  it('aceitar liga as medições; rejeitar mantém OFF', () => {
    salvarConsentimentoCookies('accepted');
    expect(lerConsentimentoCookies()).toBe('accepted');
    expect(medicoesPermitidas()).toBe(true);

    salvarConsentimentoCookies('rejected');
    expect(lerConsentimentoCookies()).toBe('rejected');
    expect(medicoesPermitidas()).toBe(false);
  });

  it('valor estranho no storage é tratado como indeciso', () => {
    try { localStorage.setItem('cookie_consent_v1', 'sim'); } catch { /* noop */ }
    expect(lerConsentimentoCookies()).toBeNull();
    expect(medicoesPermitidas()).toBe(false);
  });
});
