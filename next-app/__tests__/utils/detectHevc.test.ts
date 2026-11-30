import { describe, it, expect } from 'vitest';
import { isLikelyHevcVideo } from '@/lib/utils/detectHevc';

// Monta um box ISO-BMFF: [size:uint32][type:4 chars][payload].
function box(type: string, payload: Uint8Array): Uint8Array {
  const size = 8 + payload.length;
  const b = new Uint8Array(size);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, size);
  for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
  b.set(payload, 8);
  return b;
}

function ascii(s: string): Uint8Array {
  return new Uint8Array([...s].map((c) => c.charCodeAt(0)));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function fileDe(bytes: Uint8Array): Blob {
  return new Blob([bytes as unknown as BlobPart], { type: 'video/mp4' });
}

describe('isLikelyHevcVideo', () => {
  it('detecta HEVC quando o moov tem hvc1 (faststart: moov no começo)', async () => {
    const ftyp = box('ftyp', ascii('isommp42'));
    const moov = box('moov', concat(ascii('....trak....stsd....'), ascii('hvc1'), ascii('....')));
    const mdat = box('mdat', new Uint8Array(500));
    expect(await isLikelyHevcVideo(fileDe(concat(ftyp, moov, mdat)))).toBe(true);
  });

  it('detecta hev1 também', async () => {
    const ftyp = box('ftyp', ascii('isom'));
    const moov = box('moov', concat(ascii('xxstsd'), ascii('hev1')));
    expect(await isLikelyHevcVideo(fileDe(concat(ftyp, moov)))).toBe(true);
  });

  it('NÃO acusa HEVC quando o moov só tem avc1 (H.264)', async () => {
    const ftyp = box('ftyp', ascii('isommp42'));
    const moov = box('moov', concat(ascii('....stsd....'), ascii('avc1'), ascii('avcC')));
    const mdat = box('mdat', new Uint8Array(500));
    expect(await isLikelyHevcVideo(fileDe(concat(ftyp, moov, mdat)))).toBe(false);
  });

  it('acha o moov NO FIM do arquivo (gravação de celular sem faststart)', async () => {
    const ftyp = box('ftyp', ascii('isom'));
    const mdat = box('mdat', new Uint8Array(2000)); // precisa pular o mdat pra chegar no moov
    const moov = box('moov', concat(ascii('stsd'), ascii('hvc1')));
    expect(await isLikelyHevcVideo(fileDe(concat(ftyp, mdat, moov)))).toBe(true);
  });

  it('NÃO dá falso positivo com o fourcc dentro do mdat (só escaneia o moov)', async () => {
    const ftyp = box('ftyp', ascii('isom'));
    // 'hvc1' está no mdat (dados do vídeo), mas o codec real no moov é avc1.
    const mdat = box('mdat', concat(new Uint8Array(100), ascii('hvc1'), new Uint8Array(100)));
    const moov = box('moov', concat(ascii('stsd'), ascii('avc1')));
    expect(await isLikelyHevcVideo(fileDe(concat(ftyp, mdat, moov)))).toBe(false);
  });

  it('moov com size=0 (vai até o fim do arquivo)', async () => {
    const ftyp = box('ftyp', ascii('isom'));
    const moovBody = concat(ascii('stsd'), ascii('dvh1')); // Dolby Vision/HEVC
    const moov = new Uint8Array(8 + moovBody.length);
    new DataView(moov.buffer).setUint32(0, 0); // size=0 → até o fim
    for (let i = 0; i < 4; i++) moov[4 + i] = 'moov'.charCodeAt(i);
    moov.set(moovBody, 8);
    expect(await isLikelyHevcVideo(fileDe(concat(ftyp, moov)))).toBe(true);
  });

  it('arquivo lixo / não-MP4 → false, nunca lança', async () => {
    expect(await isLikelyHevcVideo(fileDe(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])))).toBe(false);
    expect(await isLikelyHevcVideo(fileDe(new Uint8Array(0)))).toBe(false);
  });
});
