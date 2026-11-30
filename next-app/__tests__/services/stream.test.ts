import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  mapStreamState,
  customerHostDeHls,
  mp4UrlDe,
  parseWebhookSignature,
  verifyStreamSignature,
} from '@/lib/api/_services/stream';

describe('mapStreamState', () => {
  it('ready/error mapeiam direto; o resto é pending', () => {
    expect(mapStreamState('ready')).toBe('ready');
    expect(mapStreamState('error')).toBe('error');
    for (const s of ['pendingupload', 'downloading', 'queued', 'inprogress', undefined, null, 'xyz']) {
      expect(mapStreamState(s)).toBe('pending');
    }
  });
});

describe('customerHostDeHls / mp4UrlDe', () => {
  it('extrai o host do HLS e monta o MP4', () => {
    const hls = 'https://customer-abc123.cloudflarestream.com/UID9/manifest/video.m3u8';
    const host = customerHostDeHls(hls);
    expect(host).toBe('customer-abc123.cloudflarestream.com');
    expect(mp4UrlDe(host as string, 'UID9')).toBe(
      'https://customer-abc123.cloudflarestream.com/UID9/downloads/default.mp4',
    );
  });
  it('recusa host que não é do stream', () => {
    expect(customerHostDeHls('https://evil.example.com/x/manifest/video.m3u8')).toBeNull();
    expect(customerHostDeHls(null)).toBeNull();
    expect(customerHostDeHls('não é url')).toBeNull();
  });
});

describe('parseWebhookSignature', () => {
  it('lê time e sig1', () => {
    expect(parseWebhookSignature('time=1700000000,sig1=deadbeef')).toEqual({
      time: 1700000000,
      sig: 'deadbeef',
    });
  });
  it('null quando falta time ou sig', () => {
    expect(parseWebhookSignature('sig1=abc')).toBeNull();
    expect(parseWebhookSignature('time=123')).toBeNull();
    expect(parseWebhookSignature('')).toBeNull();
    expect(parseWebhookSignature(null)).toBeNull();
  });
});

describe('verifyStreamSignature', () => {
  const secret = 'segredo-de-teste';
  const body = '{"uid":"abc","readyToStream":true}';
  const time = 1700000000;
  const sigCerta = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
  const header = `time=${time},sig1=${sigCerta}`;

  it('aceita assinatura correta dentro da janela de tempo', async () => {
    expect(await verifyStreamSignature(header, body, secret, time + 10, 300)).toBe(true);
  });
  it('recusa assinatura errada', async () => {
    expect(await verifyStreamSignature(`time=${time},sig1=${'0'.repeat(64)}`, body, secret, time, 300)).toBe(false);
  });
  it('recusa corpo adulterado', async () => {
    expect(await verifyStreamSignature(header, body + ' ', secret, time, 300)).toBe(false);
  });
  it('recusa timestamp velho', async () => {
    expect(await verifyStreamSignature(header, body, secret, time + 10000, 300)).toBe(false);
  });
  it('recusa sem secret ou header malformado', async () => {
    expect(await verifyStreamSignature(header, body, undefined, time, 300)).toBe(false);
    expect(await verifyStreamSignature('lixo', body, secret, time, 300)).toBe(false);
  });
});
