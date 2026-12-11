import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { EvidenceBundle } from '@qa-copilot/core';
import { redactEvidenceBundle } from '@qa-copilot/redaction';
import {
  buildDraftFromBundle,
  createEvidenceZip,
  createRetestZip,
  stripImageMetadata,
  stripImageMetadataFromDataUrl,
} from '../index.js';

const ascii = (s: string) => Uint8Array.from(Array.from(s, (c) => c.charCodeAt(0)));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const has = (bytes: Uint8Array, needle: string) => Buffer.from(bytes).includes(needle);
const u16 = (n: number) => Uint8Array.of((n >> 8) & 0xff, n & 0xff);
const u32be = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const u32le = (n: number) => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);

function jpegSegment(marker: number, body: Uint8Array) {
  return concat(Uint8Array.of(0xff, marker), u16(body.length + 2), body);
}
function jpegWithExif(): Uint8Array {
  return concat(
    Uint8Array.of(0xff, 0xd8),
    jpegSegment(0xe0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
    jpegSegment(0xe1, ascii('Exif\0\0GPSLatitude=41.0 Make=Apple')),
    jpegSegment(0xfe, ascii('comment-secret')),
    jpegSegment(0xda, Uint8Array.of(1, 2, 3)),
    ascii('IMAGEDATA'),
    Uint8Array.of(0xff, 0xd9),
  );
}
function pngChunk(type: string, data: Uint8Array) {
  return concat(u32be(data.length), ascii(type), data, u32be(0));
}
function pngWithMetadata(): Uint8Array {
  return concat(
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk('IHDR', new Uint8Array(13)),
    pngChunk('tEXt', ascii('Author\0Ahmet Yilmaz')),
    pngChunk('eXIf', ascii('GPSLongitude=29.0')),
    pngChunk('IDAT', ascii('PIXELS')),
    pngChunk('IEND', new Uint8Array(0)),
  );
}
function webpWithExif(): Uint8Array {
  const chunk = (id: string, data: Uint8Array) =>
    concat(ascii(id), u32le(data.length), data, data.length % 2 ? Uint8Array.of(0) : new Uint8Array(0));
  const body = concat(
    ascii('WEBP'),
    chunk('VP8X', Uint8Array.of(0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0)), // EXIF bayrağı açık
    chunk('VP8 ', ascii('PIXELS')),
    chunk('EXIF', ascii('GPSLatitude=41.0')),
  );
  return concat(ascii('RIFF'), u32le(body.length), body);
}
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

describe('stripImageMetadata — EXIF/GPS/metin metadata temizliği', () => {
  it('pozitif JPEG: EXIF (APP1) ve yorum silinir; JFIF, tarama verisi ve EOI korunur', () => {
    const out = stripImageMetadata(jpegWithExif());
    expect(has(out, 'GPSLatitude')).toBe(false);
    expect(has(out, 'Apple')).toBe(false);
    expect(has(out, 'comment-secret')).toBe(false);
    expect(has(out, 'JFIF')).toBe(true);
    expect(has(out, 'IMAGEDATA')).toBe(true);
    expect([out[0], out[1]]).toEqual([0xff, 0xd8]);
    expect([out.at(-2), out.at(-1)]).toEqual([0xff, 0xd9]);
  });

  it('pozitif PNG: tEXt ve eXIf silinir; IHDR, IDAT ve IEND korunur', () => {
    const out = stripImageMetadata(pngWithMetadata());
    expect(has(out, 'Ahmet')).toBe(false);
    expect(has(out, 'GPSLongitude')).toBe(false);
    for (const t of ['IHDR', 'IDAT', 'IEND', 'PIXELS']) expect(has(out, t), t).toBe(true);
  });

  it('pozitif WebP: EXIF chunk silinir, VP8X EXIF bayrağı temizlenir, RIFF boyutu tutarlı kalır', () => {
    const out = stripImageMetadata(webpWithExif());
    expect(has(out, 'GPSLatitude')).toBe(false);
    expect(has(out, 'PIXELS')).toBe(true);
    const vp8xFlags = out[8 + 4 + 4 + 4]!; // RIFF(4)+size(4)+WEBP(4)+'VP8X'(4)+size(4) → bayrak baytı
    expect(vp8xFlags & 0x08).toBe(0);
    const declared = out[4]! | (out[5]! << 8) | (out[6]! << 16) | (out[7]! << 24);
    expect(declared).toBe(out.length - 8);
  });

  it('negatif: tanınmayan veya bozuk veri olduğu gibi döner (çökmez)', () => {
    const junk = ascii('not an image');
    expect(stripImageMetadata(junk)).toEqual(junk);
    const truncated = jpegWithExif().slice(0, 12);
    expect(() => stripImageMetadata(truncated)).not.toThrow();
  });

  it('data URL: MIME başlığı korunur, içerik temizlenir; görsel olmayan data URL değişmez', () => {
    const out = stripImageMetadataFromDataUrl(`data:image/jpeg;base64,${b64(jpegWithExif())}`);
    expect(out.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(Buffer.from(out.split(',')[1]!, 'base64').includes('GPSLatitude')).toBe(false);
    expect(stripImageMetadataFromDataUrl('data:text/plain;base64,aGk=')).toBe('data:text/plain;base64,aGk=');
  });
});

function bundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return {
    id: 'b-zip',
    createdAt: '2026-12-03T18:00:00.000Z',
    channel: 'web',
    environment: { platform: 'web', browser: 'Chrome 131' },
    steps: [],
    networkErrors: [],
    consoleErrors: [],
    files: [],
    noiseFilteredCount: 0,
    ...overrides,
  };
}
function zipOf(b: EvidenceBundle, opts?: Parameters<typeof createEvidenceZip>[3]) {
  const { sanitized, report } = redactEvidenceBundle(b);
  const draft = buildDraftFromBundle(sanitized, report);
  return { zip: unzipSync(createEvidenceZip(b.id === 'b-zip' ? sanitized : sanitized, draft, report, opts)), sanitized, report, draft };
}

describe('createEvidenceZip — son kapı ve güvenli dosya adları', () => {
  it('pozitif: ham (maskelenmemiş) bundle verilse bile zip içindeki metinlerde sızıntı olmaz ve audit’e işlenir', () => {
    const raw = bundle({
      userNote: 'ahmet@test.internal ile denendi',
      consoleErrors: [{ id: 'c1', timestamp: '1', level: 'error', message: 'fail for ali@test.internal' }],
      files: [{ id: 'f1', name: 'log.txt', mimeType: 'text/plain', sizeBytes: 5, kind: 'logcat', contentText: 'password=Hunter2x' }],
    });
    const { report } = redactEvidenceBundle(raw);
    const draft = buildDraftFromBundle(raw, report); // BİLEREK ham bundle'dan taslak
    const zip = unzipSync(createEvidenceZip(raw, draft, report));
    const all = Object.entries(zip).map(([k, v]) => `${k}\n${strFromU8(v)}`).join('\n');
    expect(all).not.toContain('ahmet@test.internal');
    expect(all).not.toContain('ali@test.internal');
    expect(all).not.toContain('Hunter2x');
    const audit = JSON.parse(strFromU8(zip['redaction-audit.json']!));
    expect(audit.finalGateRedactions).toBeGreaterThan(0);
  });

  it('rapor aynı veriyi bir kez sayar', () => {
    const { draft } = zipOf(bundle({
      consoleErrors: ['c1', 'c2', 'c3'].map((id) => ({ id, timestamp: '1', level: 'error' as const, message: 'TCKN 10000000146' })),
    }));
    expect(draft.redactionsApplied).toBe(1);
  });

  it('görselin vurgusuz ara hâli arşive girmez', () => {
    const { zip } = zipOf(bundle({
      files: [{
        id: 'shot', name: 'a.png', mimeType: 'image/png', sizeBytes: 3, kind: 'screenshot', dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        highlightLayer: { baseDataUrl: 'data:image/png;base64,VGFiYW4tZ8O2cnNlbA==', areas: [{ x: 1, y: 1, w: 9, h: 9 }] },
      }],
    }));
    const all = Object.values(zip).map((bytes) => strFromU8(bytes, true)).join('\n');
    expect(all).not.toContain('VGFiYW4t');
    expect(all).not.toContain('Taban-');
    expect(all).not.toContain('highlightLayer');
  });

  it('negatif: zaten maskeli bundle’da son kapı ek maskeleme yapmaz (finalGateRedactions = 0)', () => {
    const { zip } = zipOf(bundle({ userNote: 'ahmet@test.internal' }));
    const audit = JSON.parse(strFromU8(zip['redaction-audit.json']!));
    expect(audit.finalGateRedactions).toBe(0);
  });

  it('çakışan dosya adları birbirini ezmez; .. ve yol ayracı güvenli hale gelir', () => {
    const f = (id: string, name: string) => ({ id, name, mimeType: 'text/plain', sizeBytes: 1, kind: 'logcat' as const, contentText: `icerik-${id}` });
    const { zip } = zipOf(bundle({ files: [f('1', 'a b.txt'), f('2', 'a_b.txt'), f('3', '..'), f('4', '../../etc/passwd')] }));
    const attachments = Object.keys(zip).filter((k) => k.startsWith('attachments/'));
    expect(attachments).toHaveLength(4);
    for (const k of attachments) {
      expect(k).not.toContain('..');
      expect(k.split('/')).toHaveLength(2); // klasör kaçışı yok
    }
    const contents = attachments.map((k) => strFromU8(zip[k]!)).sort();
    expect(contents).toEqual(['icerik-1', 'icerik-2', 'icerik-3', 'icerik-4']);
  });

  it('ekran görüntüsü uzantısı MIME’a göre seçilir ve EXIF temizlenir', () => {
    const shot = (id: string, mime: string, bytes: Uint8Array) => ({
      id, name: `${id}.bin`, mimeType: mime, sizeBytes: bytes.length, kind: 'screenshot' as const,
      dataUrl: `data:${mime};base64,${b64(bytes)}`,
    });
    const { zip } = zipOf(bundle({ files: [shot('s1', 'image/jpeg', jpegWithExif()), shot('s2', 'image/png', pngWithMetadata())] }));
    expect(Object.keys(zip)).toContain('screenshot-redacted-1.jpg');
    expect(Object.keys(zip)).toContain('screenshot-redacted-2.png');
    expect(has(zip['screenshot-redacted-1.jpg']!, 'GPSLatitude')).toBe(false);
    expect(has(zip['screenshot-redacted-2.png']!, 'Ahmet')).toBe(false);
  });

  it('tırnaklı password="…" içeren bundle zip içinde GEÇERLİ JSON üretir ve ham cURL/HAR sırlarını sızdırmaz', () => {
    const rawCurl = [
      'curl -X POST https://api.test/pay',
      ['-u', 'ops:TopSecret99'].join(' '),
      `-b 'JSESSIONID=sess999'`,
      `-H 'X-Api-Key: key-opaque-42'`,
    ].join(' ');
    const rawHar = JSON.stringify({
      log: {
        entries: [
          {
            request: {
              headers: [
                { name: 'Cookie', value: 'auth=harSecret88' },
                { name: 'Content-Type', value: 'application/json' },
              ],
            },
          },
        ],
      },
    });
    const b = bundle({
      userNote: 'login with password="QuotedSecret77" failed',
      files: [
        { id: 'f1', name: 'request.curl', mimeType: 'text/plain', sizeBytes: rawCurl.length, kind: 'curl', contentText: rawCurl },
        { id: 'f2', name: 'trace.har', mimeType: 'application/json', sizeBytes: rawHar.length, kind: 'har', contentText: rawHar },
      ],
    });
    const { zip } = zipOf(b);

    // Tüm .json dosyaları sözdizimsel olarak geçerli JSON kalmalıdır
    for (const key of ['finding-report.json', 'evidence-bundle-redacted.json', 'redaction-audit.json']) {
      expect(() => JSON.parse(strFromU8(zip[key]!)), `${key} geçerli JSON olmalı`).not.toThrow();
    }
    const audit = JSON.parse(strFromU8(zip['redaction-audit.json']!));
    expect(audit.finalGateRedactions).toBe(0);

    const allText = Object.values(zip).map((v) => strFromU8(v)).join('\n');
    expect(allText).not.toContain('QuotedSecret77');
    expect(allText).not.toContain('TopSecret99');
    expect(allText).not.toContain('sess999');
    expect(allText).not.toContain('key-opaque-42');
    expect(allText).not.toContain('harSecret88');
    expect(allText).toContain('application/json');
  });
});

describe('yeniden test günlükleri (.zip)', () => {
  const tckn = '10000000146';
  const orderNo = '10000000147';
  const retestBundle: EvidenceBundle = {
    id: 'b-retest',
    createdAt: '2026-12-11T13:40:00.000Z',
    channel: 'web',
    environment: { platform: 'web', browser: 'Chrome 143', url: 'https://shop.example.test/checkout' },
    steps: [{ id: 's1', timestamp: '2026-12-11T13:40:01.000Z', action: 'click', label: `Müşteri ${tckn}, sipariş ${orderNo} satırı` }],
    networkErrors: [{ id: 'n1', timestamp: '2026-12-11T13:40:03.000Z', method: 'GET', url: 'https://shop.example.test/api/sepet', status: 0 }],
    networkRequests: [{
      id: 'r1', timestamp: '2026-12-11T13:40:02.000Z', method: 'POST', url: 'https://shop.example.test/api/kupon', status: 200,
      responseBody: JSON.stringify({ email: 'ali.veli@example.com' }),
    }],
    consoleErrors: [{ id: 'c1', timestamp: '2026-12-11T13:40:04.000Z', level: 'error', message: 'Sepet hesaplanamadı' }],
    files: [{ id: 'f1', name: 'x.png', kind: 'screenshot', mimeType: 'image/png', sizeBytes: 4, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }],
    noiseFilteredCount: 0,
  };
  const input = { issueKey: 'QA-412', testedAt: '2026-12-11T13:41:00.000Z', bundle: retestBundle };

  it('yalnız maskelenmiş günlükleri içerir; bulgu raporu ve görüntü girmez', () => {
    const entries = unzipSync(createRetestZip(input));
    expect(Object.keys(entries).sort()).toEqual([
      'console-logs-redacted.txt',
      'evidence-bundle-redacted.json',
      'network-errors-redacted.json',
      'network-requests-redacted.json',
      'redaction-audit.json',
      'yeniden-test-ozeti.txt',
    ]);
    const all = Object.values(entries).map((bytes) => strFromU8(bytes)).join('\n');
    expect(all).not.toContain(tckn);
    expect(all).not.toContain('ali.veli@example.com');
    expect(all).not.toContain('iVBORw0KGgo');
    expect(all).toContain(orderNo);
    expect(strFromU8(entries['yeniden-test-ozeti.txt']!).replace('\uFEFF', '').split('\n')).toEqual([
      'Yeniden test: QA-412',
      'Zaman: 2026-12-11T13:41:00.000Z',
      'Sayfa: https://shop.example.test/checkout',
      '',
      'Adımlar',
      `1. Müşteri [REDACTED:TCKN_1], sipariş ${orderNo} satırı`,
      '',
      'Ağ istekleri',
      'POST https://shop.example.test/api/kupon: 200',
      'GET https://shop.example.test/api/sepet: ağ hatası',
      '',
      'Konsol',
      'Sepet hesaplanamadı',
      '',
    ]);
    expect(JSON.parse(strFromU8(entries['redaction-audit.json']!)).totalRedactions).toBeGreaterThan(0);
  });

  it('seçilmeyen tür için dosya yazmaz; zaten maskeli paketi değiştirmez', () => {
    const { sanitized } = redactEvidenceBundle({ ...retestBundle, networkErrors: [], networkRequests: [], consoleErrors: [] });
    const entries = unzipSync(createRetestZip({ ...input, bundle: sanitized }));
    expect(Object.keys(entries).sort()).toEqual(['evidence-bundle-redacted.json', 'redaction-audit.json', 'yeniden-test-ozeti.txt']);
    expect(JSON.parse(strFromU8(entries['evidence-bundle-redacted.json']!)).steps).toEqual(sanitized.steps);
  });

  it('aynı seçim hep aynı baytları üretir: yeniden deneme ikinci ek oluşturmaz', async () => {
    const first = createRetestZip(input);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(Buffer.from(createRetestZip(input)).equals(Buffer.from(first))).toBe(true);
  });
});
