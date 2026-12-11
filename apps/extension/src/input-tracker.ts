/**
 * Alan değişikliğini alan başına bir kez kaydetmek için "değişti" işaretlerini tutar.
 *
 * Yerel `change` olayı iki durumda gelmez: shadow DOM'da (olay `composed` değildir) ve sayfanın değeri her tuşta
 * kendi yazdığı maskeli/denetimli alanlarda. `input` ve `focusout` ikisinde de gelir: `input` alanı işaretler,
 * `change` işareti siler, `focusout` işaret duruyorsa kaydettirir.
 *
 * Alan DEĞERİ burada hiçbir yerde okunmaz (AGENTS.md §3).
 */
export interface InputTracker<T extends object> {
  markInput(field: T): void;
  /** İşaret varsa siler ve `true` döner (adım henüz kaydedilmedi). */
  consume(field: T): boolean;
}

export function createInputTracker<T extends object>(): InputTracker<T> {
  const dirty = new WeakSet<T>();
  return {
    markInput: (field) => { dirty.add(field); },
    consume: (field) => dirty.delete(field),
  };
}
