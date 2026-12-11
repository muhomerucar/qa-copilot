/** Karakter kümesi yazılmazsa bazı görüntüleyiciler metni yerel kod sayfasıyla açar ve Türkçe harfler bozulur. */
export const UTF8_TEXT_MIME = 'text/plain;charset=utf-8';

const UTF8_BOM = '\uFEFF';
const utf8 = new TextEncoder();

/** TXT dosyasının baytları. BOM, Windows ve Xray görüntüleyicilerine UTF-8 olduğunu söyler; varsa yinelenmez. */
export function encodeTextFile(text: string): Uint8Array {
  return utf8.encode(text.startsWith(UTF8_BOM) ? text : UTF8_BOM + text);
}
