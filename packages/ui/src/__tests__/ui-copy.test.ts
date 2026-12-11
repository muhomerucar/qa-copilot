import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS } from '@qa-copilot/llm-adapters';

/**
 * Türkçe arayüz metni taraması (`.agents/skills/qa-copilot-tr-copy`, SKILL §1 Temel 1 ve 2).
 * Bileşenlerdeki görünür metin adayları (JSX metni + dize sabitleri) çıkarılır; kod parçaları (sınıf adı, yol,
 * tek tanımlayıcı) ayıklanır. Kural yalnızca ölçülebilir olanı denetler; üslup rehberi beceridedir.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMPONENTS = join(SRC, 'components');
const files = [
  ...readdirSync(COMPONENTS).filter((f) => f.endsWith('.tsx')).map((f) => join(COMPONENTS, f)),
  join(SRC, 'AppShell.tsx'),
];

/** Teknik yapılandırma ekranı: sağlayıcı/uç nokta gibi terimler burada meşrudur (AGENTS.md §4.5). */
const SETTINGS_ONLY = new Set(['SettingsView.tsx', 'TrackedServicesCard.tsx']);

/** Akışa sızmaması gereken İngilizce/teknik terimler (biçim adları HAR, cURL, JSON, Markdown, log serbesttir). */
const FLOW_BANNED = /\b(charter|mock|endpoint|payload|blur|preview|draft|offline|pat)\b/i;

export function visibleTexts(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const out: string[] = [];
  const noClass = code
    .replace(/className=(\{`[^`]*`\}|"[^"]*"|\{'[^']*'\})/g, '')
    // JSX varlıkları metindir; `;` içerdikleri için kod sanılıp atlanmasınlar
    .replace(/&amp;/g, '&')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"');
  for (const m of noClass.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  for (const m of noClass.matchAll(/>([^<>{}]*[A-Za-zÇĞİÖŞÜçğıöşü][^<>{}]*)</g)) {
    const t = m[1]!.replace(/\s+/g, ' ').trim();
    // `>` ile `<` arasına düşen kod (tür parametresi, üçlü ifade) metin değildir
    if (!/[;=]|&&|\|\||\?\s*\(/.test(t)) out.push(t);
  }
  return out.filter((t) => /\s/.test(t) || /\.\.\.|…/.test(t)).filter((t) => !/^(qc-|\.{0,2}\/|@)/.test(t));
}

/**
 * Cümle düzeni: ilk kelimeden sonra büyük harf yalnızca özel ad / kısaltma, cümle başı (`. : ? ! →` sonrası) ve
 * akışın adım adlarında olur (AGENTS.md §4.5: Yakala → Kontrol Et → Bulgu Kaydı; ürünün kendi adlarıdır).
 * Tamamı büyük harfli kısaltmalar (HAR, TCKN, POST) zaten yakalanmaz. Kopyalanan rapor başlıkları (`#`) çıktıdır.
 */
const PROPER = new Set([
  'AI', 'Jira', 'Xray', 'Markdown', 'Logcat', 'GitHub', 'ChatGPT', 'Claude', 'Copilot', 'Cloud', 'Data', 'Center', 'Wiki',
  'Markup', 'GraphQL', 'Co-Pilot', 'Chrome', 'Firefox', 'Enter', 'Tab', 'Shift', 'Escape', 'Ayarlar', 'Ayarlar’dan', "Ayarlar'dan",
  'Jira’dan', 'Jira’ya', 'Jira’yı', "Jira'ya", "Jira'dan", "Jira'da", 'Ollama', 'BYO-Chat', 'Studio',
]);
const STEP_NAMES = /Kontrol Et|Bulgu Kaydı/g;

export function titleCaseWords(t: string): string[] {
  if (/^#/.test(t.trim())) return [];
  // Şablon değişkeninin içeriği bilinmez (bir cümle olabilir): ardından gelen kelime yeni cümle sayılır
  const tokens = t.replace(/\$\{[^}]*\}/g, ' X. ').replace(STEP_NAMES, 'adım').split(/\s+/).filter(Boolean);
  const bad: string[] = [];
  let seenWord = false;
  for (let i = 0; i < tokens.length; i++) {
    // Harf içermeyen parçalar (`+`, `&`, `/`) kelime sayılmaz: `+ Görüntü çek` cümle düzenindedir
    if (!/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(tokens[i]!)) continue;
    const first = !seenWord;
    seenWord = true;
    if (first) continue;
    const w = tokens[i]!.replace(/^[(“"'+[]+|[)\]”"',;.:?!]+$/g, '');
    if (!/^[A-ZÇĞİÖŞÜ][a-zçğıöşü]/.test(w) || PROPER.has(w)) continue;
    if (/[.:?!→]$/.test(tokens[i - 1]!)) continue; // yeni cümle
    bad.push(w);
  }
  return bad;
}

/** Üç nokta yerine tek karakter "…" (yer tutucu, yükleniyor metni). JS yayılımı (`...x`) metin değildir. */
export const asciiEllipsis = (t: string) => /\.\.\.(?![A-Za-z_$({[])/.test(t);

describe('kuralın kendisi', () => {
  it('üç nokta: metindeki "..." yakalanır, "…" ve kod yayılımı yakalanmaz', () => {
    expect(asciiEllipsis('Yakalanıyor...')).toBe(true);
    expect(asciiEllipsis("curl 'https://...' yapıştır")).toBe(true);
    expect(asciiEllipsis('Yakalanıyor…')).toBe(false);
    expect(asciiEllipsis('{...props}')).toBe(false);
  });

  it('yasak terim: tam kelime eşleşir; Türkçe içinde geçen benzer harfler eşleşmez', () => {
    expect(FLOW_BANNED.test('Oturum hedefi (charter)')).toBe(true);
    expect(FLOW_BANNED.test('Yerel %100 Offline')).toBe(true);
    expect(FLOW_BANNED.test('Oturum PAT hazır')).toBe(true);
    expect(FLOW_BANNED.test('Bağlantı anahtarı hazır')).toBe(false);
    expect(FLOW_BANNED.test('cURL veya log metni yapıştır')).toBe(false);
    expect(FLOW_BANNED.test('Görselde alan gizle')).toBe(false);
  });

  it('çıkarıcı: sınıf adı ve yorum metin sayılmaz; JSX metni ve yer tutucu sayılır', () => {
    const t = visibleTexts(`// Blur preview notu
      <input className="qc-input qc-mock" placeholder="Seçiniz..." /><span>Oturum hedefi (charter)</span>`);
    expect(t).toContain('Seçiniz...');
    expect(t).toContain('Oturum hedefi (charter)');
    expect(t.join(' ')).not.toMatch(/qc-mock|Blur preview/);
    const code = visibleTexts(`const [m, setM] = useState<'blur' | 'box'>('blur'); const x = a ? <A /> : b && draft ? (<B />) : null;`);
    expect(code.join(' ')).not.toMatch(/useState|draft \?/);
  });
});

describe('kuralın kendisi: cümle düzeni', () => {
  it('ilk kelimeden sonraki büyük harf yakalanır', () => {
    expect(titleCaseWords('Raporu Kopyala')).toEqual(['Kopyala']);
    expect(titleCaseWords('Jira Bağlantısı (Opsiyonel)')).toEqual(['Bağlantısı', 'Opsiyonel']);
  });
  it('özel ad, kısaltma, cümle başı ve adım adı yakalanmaz', () => {
    expect(titleCaseWords('AI ile geliştir')).toEqual([]);
    expect(titleCaseWords('Jira Cloud Markdown kopyalandı')).toEqual([]);
    expect(titleCaseWords('cURL, HAR JSON veya Logcat metni')).toEqual([]);
    expect(titleCaseWords('Sıradaki: Gizlilik kontrolü')).toEqual([]);
    expect(titleCaseWords('Yakala → Kontrol Et → Bulgu Kaydı')).toEqual([]);
    expect(titleCaseWords('## Kapsanan Alanlar')).toEqual([]);
    expect(titleCaseWords('+ Görüntü çek')).toEqual([]);
    expect(titleCaseWords('Liste alınamadı: ${e}. Yalnızca başlık gönderilir.')).toEqual([]);
    expect(titleCaseWords('Ekran Görüntüleri (${n})')).toEqual(['Görüntüleri']);
  });
  it('çıkarıcı JSX varlığı içeren metni de okur', () => {
    expect(visibleTexts('<label>Ağ &amp; Konsol Hataları</label>')).toContain('Ağ & Konsol Hataları');
  });
});

describe('arayüz metni taraması (tüm bileşenler)', () => {
  it('"..." yerine "…" kullanılır', () => {
    const bad = files.flatMap((f) => visibleTexts(readFileSync(f, 'utf-8')).filter(asciiEllipsis).map((t) => `${basename(f)}: ${t}`));
    expect(bad).toEqual([]);
  });

  it('düğme, başlık ve etiketler cümle düzenindedir (Ayarlar dahil)', () => {
    const bad = files.flatMap((f) =>
      visibleTexts(readFileSync(f, 'utf-8'))
        .filter((t) => titleCaseWords(t).length > 0)
        .map((t) => `${basename(f)}: ${t}`),
    );
    expect(bad).toEqual([]);
  });

  it('akış ekranlarında teknik/İngilizce terim yok (Ayarlar hariç)', () => {
    const bad = files
      .filter((f) => !SETTINGS_ONLY.has(basename(f)))
      .flatMap((f) => visibleTexts(readFileSync(f, 'utf-8')).filter((t) => FLOW_BANNED.test(t)).map((t) => `${basename(f)}: ${t}`));
    expect(bad).toEqual([]);
  });
});

/**
 * Sağlayıcı adları ve ipuçları Ayarlar'da görünür, ama ad hata metinleriyle akışa da taşınır
 * (`<ad> için geçerli bir sunucu adresi…`). Bu yüzden akış yasakları ve ek teknik terimler burada da geçerlidir.
 */
const PRESET_BANNED = /\b(iam|adc|sigv4|deterministik|prompt\w*|extension|gateway|ekosistemi|personal access token|llm)\b/i;
/** Marka ve ürün adları (cümle düzeni istisnası). */
const BRANDS = new Set([
  'Azure', 'OpenAI', 'Foundry', 'Google', 'Vertex', 'AWS', 'Bedrock', 'Models', 'Anthropic', 'API', 'Gemini',
  'LM', 'OpenRouter', 'LiteLLM', 'GPT', 'Llama',
]);
const presetTexts = Object.values(PROVIDER_PRESETS).flatMap((p) => [p.label, p.hint]);

describe('kuralın kendisi: sağlayıcı metni', () => {
  it('ek teknik terimler yakalanır, Türkçe karşılıkları yakalanmaz', () => {
    expect(PRESET_BANNED.test('Kurumsal IAM / ADC kimlik doğrulaması')).toBe(true);
    expect(PRESET_BANNED.test('maskelenmiş promptu kopyala')).toBe(true);
    expect(PRESET_BANNED.test('Gateway veya Extension üzerinden')).toBe(true);
    expect(PRESET_BANNED.test('Kurum hesabıyla ara sunucu üzerinden çalışır')).toBe(false);
    expect(PRESET_BANNED.test('maskelenmiş istemi kopyala')).toBe(false);
  });
});

describe('sağlayıcı adları ve ipuçları (Ayarlar + akıştaki hata metinleri)', () => {
  it('akış yasakları ve teknik terimler yok', () => {
    expect(presetTexts.filter((t) => FLOW_BANNED.test(t) || PRESET_BANNED.test(t))).toEqual([]);
  });

  it('cümle düzeni (marka adları hariç) ve "…" kuralı', () => {
    const bad = presetTexts.filter(
      (t) => asciiEllipsis(t) || titleCaseWords(t).some((w) => !BRANDS.has(w.replace(/[’'].*$/, ''))),
    );
    expect(bad).toEqual([]);
  });
});
