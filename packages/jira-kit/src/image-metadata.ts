/**
 * Görsellerden EXIF/GPS/cihaz bilgisi ve metin metadata'sını deterministik olarak siler.
 *
 * Neden canvas ile yeniden kodlamıyoruz? Canvas yalnızca tarayıcıda vardır ve kaliteyi bozar;
 * burada piksel verisine dokunmadan yalnızca metadata bölümleri atılır (Node + tarayıcı, birim test edilebilir).
 *
 * Desteklenen: JPEG (APP1 EXIF/XMP, APP13 Photoshop, COM), PNG (tEXt/zTXt/iTXt/eXIf/tIME),
 * WebP (EXIF/XMP chunk'ları ve VP8X bayrakları). Tanınmayan veya bozuk veri OLDUĞU GİBİ döner.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DROP_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
const JPEG_DROP_MARKERS = new Set([0xe1, 0xed, 0xfe]); // APP1 (EXIF/XMP), APP13 (Photoshop), COM
const WEBP_DROP_CHUNKS = new Set(['EXIF', 'XMP ']);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

function stripJpeg(bytes: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) return bytes; // bozuk yapı
    const marker = bytes[i + 1]!;
    if (marker === 0xda || marker === 0xd9) {
      parts.push(bytes.subarray(i)); // tarama verisi ve EOI olduğu gibi
      return concat(parts);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > bytes.length) return bytes;
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    const end = i + 2 + length;
    if (length < 2 || end > bytes.length) return bytes;
    if (!JPEG_DROP_MARKERS.has(marker)) parts.push(bytes.subarray(i, end));
    i = end;
  }
  return bytes;
}

function stripPng(bytes: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const length = ((bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!) >>> 0;
    const end = i + 12 + length;
    if (end > bytes.length) return bytes;
    const type = fourcc(bytes, i + 4);
    if (!PNG_DROP_CHUNKS.has(type)) parts.push(bytes.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return concat(parts);
}

function stripWebp(bytes: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [bytes.subarray(0, 12)];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const type = fourcc(bytes, i);
    const size = (bytes[i + 4]! | (bytes[i + 5]! << 8) | (bytes[i + 6]! << 16) | (bytes[i + 7]! << 24)) >>> 0;
    const end = i + 8 + size + (size % 2);
    if (end > bytes.length + (size % 2)) return bytes;
    const chunk = bytes.slice(i, Math.min(end, bytes.length));
    if (!WEBP_DROP_CHUNKS.has(type)) {
      if (type === 'VP8X' && chunk.length > 8) chunk[8] = chunk[8]! & ~(0x08 | 0x04); // EXIF + XMP bayrakları
      parts.push(chunk);
    }
    i = end;
  }
  const out = concat(parts);
  const riffSize = out.length - 8;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >>> 8) & 0xff;
  out[6] = (riffSize >>> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;
  return out;
}

export function stripImageMetadata(bytes: Uint8Array): Uint8Array {
  try {
    if (bytes.length > 8 && PNG_SIGNATURE.every((b, idx) => bytes[idx] === b)) return stripPng(bytes);
    if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return stripJpeg(bytes);
    if (bytes.length > 12 && fourcc(bytes, 0) === 'RIFF' && fourcc(bytes, 8) === 'WEBP') return stripWebp(bytes);
  } catch {
    /* bozuk veri: olduğu gibi döner */
  }
  return bytes;
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  if (typeof atob !== 'function') return null;
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** `data:image/...;base64,` biçimindeki görselin metadata'sını temizler; görsel olmayan veya çözülemeyen girdi değişmez. */
export function stripImageMetadataFromDataUrl(dataUrl: string): string {
  const match = /^(data:image\/[a-z0-9.+-]+;base64,)(.*)$/is.exec(dataUrl);
  if (!match) return dataUrl;
  const bytes = base64ToBytes(match[2]!);
  if (!bytes) return dataUrl;
  return `${match[1]}${bytesToBase64(stripImageMetadata(bytes))}`;
}

/** Görsel data URL'inden dosya uzantısı seçer (varsayılan png). */
export function imageExtensionFromDataUrl(dataUrl: string): 'png' | 'jpg' | 'webp' | 'gif' {
  const mime = /^data:image\/([a-z0-9.+-]+)/i.exec(dataUrl)?.[1]?.toLowerCase();
  if (mime === 'jpeg' || mime === 'jpg') return 'jpg';
  if (mime === 'webp') return 'webp';
  if (mime === 'gif') return 'gif';
  return 'png';
}
