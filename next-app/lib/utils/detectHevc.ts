// detectHevc — descobre, pelos BYTES do arquivo, se um vídeo está em HEVC/
// H.265 (ou Dolby Vision sobre HEVC). Serve só pra AVISAR no upload: a WebView
// do Android não decodifica H.265, então vídeo gravado em iPhone (HEVC por
// padrão) fica invisível pra quem assiste no Android — é o `media error code
// 3/4` que apareceu em massa no /admin/errors (2026-11-30, @luisaraujo).
//
// NUNCA bloqueia: num iPhone o vídeo toca normalmente, e detecção por bytes
// não é 100% (clipe raro com moov gigante, container exótico). Qualquer falha
// → devolve false (não avisa), nunca atrapalha o upload.
//
// Como: caminha os boxes ISO-BMFF de nível superior SEM baixar o arquivo
// inteiro (só os headers de 8/16 bytes e o box `moov`, que é pequeno e pode
// estar no começo — faststart — OU no fim — gravação de celular). Dentro do
// `moov` procura o fourcc do codec: hvc1/hev1/hvcC (HEVC) ou dvh1/dvhe (Dolby
// Vision/HEVC). H.264 usa avc1/avcC e não casa — por isso só o HEVC avisa.

const MARCADORES_HEVC = ['hvc1', 'hev1', 'hvcC', 'dvh1', 'dvhe'] as const;
// moov de clipe curto é pequeno (<1 MB); teto de segurança pra não ler um
// moov absurdo inteiro na memória do celular.
const MAX_MOOV_BYTES = 8 * 1024 * 1024;
// Nunca entrar em loop num arquivo corrompido/não-MP4.
const MAX_BOXES = 128;

async function lerView(file: Blob, inicio: number, fim: number): Promise<DataView | null> {
  try {
    const buf = await file.slice(inicio, fim).arrayBuffer();
    return new DataView(buf);
  } catch {
    return null;
  }
}

function fourcc(view: DataView, offset: number): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += String.fromCharCode(view.getUint8(offset + i));
  return s;
}

function contemMarcador(view: DataView): boolean {
  const alvos = MARCADORES_HEVC.map((m) => [
    m.charCodeAt(0),
    m.charCodeAt(1),
    m.charCodeAt(2),
    m.charCodeAt(3),
  ]);
  const n = view.byteLength;
  for (let i = 0; i + 4 <= n; i++) {
    const b0 = view.getUint8(i);
    for (const a of alvos) {
      if (
        b0 === a[0] &&
        view.getUint8(i + 1) === a[1] &&
        view.getUint8(i + 2) === a[2] &&
        view.getUint8(i + 3) === a[3]
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * true se o arquivo de vídeo parece estar em HEVC/H.265. Advisory: só chame
 * com arquivos já classificados como vídeo. Nunca lança.
 */
export async function isLikelyHevcVideo(file: Blob): Promise<boolean> {
  try {
    const tamanho = file.size;
    let offset = 0;
    for (let n = 0; n < MAX_BOXES && offset + 8 <= tamanho; n++) {
      const header = await lerView(file, offset, Math.min(offset + 16, tamanho));
      if (!header || header.byteLength < 8) return false;
      let size = header.getUint32(0);
      const tipo = fourcc(header, 4);
      let headerLen = 8;
      if (size === 1) {
        // size==1 → largesize de 64 bits nos 8 bytes seguintes.
        if (header.byteLength < 16) return false;
        const hi = header.getUint32(8);
        const lo = header.getUint32(12);
        size = hi * 2 ** 32 + lo;
        headerLen = 16;
      } else if (size === 0) {
        // size==0 → o box vai até o fim do arquivo (geralmente o último).
        size = tamanho - offset;
      }
      if (size < headerLen) return false; // header inconsistente = não confio
      if (tipo === 'moov') {
        const fimMoov = Math.min(offset + size, offset + MAX_MOOV_BYTES, tamanho);
        const corpo = await lerView(file, offset + headerLen, fimMoov);
        if (!corpo) return false;
        return contemMarcador(corpo);
      }
      offset += size;
    }
    return false;
  } catch {
    return false;
  }
}
