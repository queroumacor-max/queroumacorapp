// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { extrairAcesso } from '@/lib/api/accessLog';

describe('accessLog — extração de IP/UA (Marco Civil)', () => {
  it('prioriza cf-connecting-ip', () => {
    const h = new Headers({
      'cf-connecting-ip': '203.0.113.7',
      'x-real-ip': '10.0.0.1',
      'x-forwarded-for': '198.51.100.9, 10.0.0.2',
      'user-agent': 'UA/1.0',
    });
    expect(extrairAcesso(h)).toEqual({ ip: '203.0.113.7', userAgent: 'UA/1.0' });
  });

  it('cai pra x-real-ip e depois pra 1ª entrada do x-forwarded-for', () => {
    expect(extrairAcesso(new Headers({ 'x-real-ip': '10.0.0.1' })).ip).toBe('10.0.0.1');
    expect(
      extrairAcesso(new Headers({ 'x-forwarded-for': '198.51.100.9, 10.0.0.2' })).ip,
    ).toBe('198.51.100.9');
  });

  it('sem header de IP → null; UA capado em 500 chars', () => {
    const r = extrairAcesso(new Headers({ 'user-agent': 'x'.repeat(900) }));
    expect(r.ip).toBeNull();
    expect(r.userAgent).toHaveLength(500);
  });
});
