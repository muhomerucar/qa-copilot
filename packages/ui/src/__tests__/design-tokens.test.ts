import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * "Tasarım lint": tasarım sistemi kuralları (AGENTS.md §4.2 ve tipografi ölçeği) kod taranarak otomatik denetlenir.
 * Bir ekran ya da stil bu kuralları ihlal ederse test, ihlal eden satırı gösterir.
 */
const SRC = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(SRC, p), 'utf-8');
const tsxFiles = (dir: string): string[] =>
  readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsxFiles(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : [],
  );
const lines = (src: string) => src.split('\n').map((text, i) => ({ n: i + 1, text }));

const uiCss = read('styles/ui.css');
const tokensCss = read('styles/tokens.css');
const components = [...tsxFiles('components'), 'AppShell.tsx'];

function reducedMotionStoppedSelectors(): string[] {
  const css = uiCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css);
  return [...(reduced?.[1] ?? '').matchAll(/([^{}]+)\{\s*animation:\s*none\b/g)]
    .flatMap(([, selectors]) => selectors!.split(',').map((selector) => selector.trim()));
}

describe('tipografi ölçeği (--fs-*)', () => {
  it('tokens.css 7 kademeyi artan sırada tanımlar', () => {
    const sizes = ['2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl'].map((k) => {
      const m = new RegExp(`--fs-${k}:\\s*([0-9.]+)px`).exec(tokensCss);
      expect(m, `--fs-${k} tanımlı olmalı`).not.toBeNull();
      return Number(m![1]);
    });
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(new Set(sizes).size).toBe(sizes.length);
  });

  it('ui.css içindeki her font-size ölçekten gelir (ham px yok)', () => {
    const bad = lines(uiCss).filter(({ text }) => /font-size:\s*(?![\s]|var\(--fs-)/.test(text));
    expect(bad, `ham font-size: ${JSON.stringify(bad)}`).toEqual([]);
  });

  it('lint kuralının kendisi: ham px yakalanır, ölçek değişkeni geçer (boş geçmesin)', () => {
    const rule = /font-size:\s*(?![\s]|var\(--fs-)/;
    expect(rule.test('  font-size: 12px;')).toBe(true);
    expect(rule.test('font-size:13.5px')).toBe(true);
    expect(rule.test('  font-size: var(--fs-xs);')).toBe(false);
  });

  it('bileşenlerde sayısal inline fontSize yok (ölçek değişkeni ya da sınıf kullanılır)', () => {
    const bad = components.flatMap((f) =>
      lines(read(f))
        .filter(({ text }) => /fontSize:\s*[0-9]/.test(text))
        .map(({ n, text }) => `${f}:${n} ${text.trim()}`),
    );
    expect(bad).toEqual([]);
  });
});

describe('aralık disiplini: ham px aralıklar 2px ızgarasında', () => {
  const offGrid = (text: string) =>
    [...text.matchAll(/(?:gap|padding|margin)[a-z-]*:([^;]*)/g)]
      .flatMap((d) => [...d[1]!.matchAll(/(-?\d+(?:\.\d+)?)px/g)])
      .filter((m) => Number(m[1]) % 2 !== 0 && Math.abs(Number(m[1])) !== 1);

  it('ui.css içinde tek sayılı (3, 5, 7, 9, 13…) ham aralık yok; 1px yalnızca ince çizgi telafisi için', () => {
    const bad = lines(uiCss)
      .filter(({ text }) => offGrid(text).length > 0)
      .map(({ n, text }) => `${n}: ${text.trim()}`);
    expect(bad, `ızgara dışı aralık: ${JSON.stringify(bad)}`).toEqual([]);
  });

  it('lint kuralının kendisi: tek sayı yakalanır, çift sayı ve 1px geçer (boş geçmesin)', () => {
    expect(offGrid('  gap: 7px;')).toHaveLength(1);
    expect(offGrid('  padding: 2px 9px;')).toHaveLength(1);
    expect(offGrid('  gap: 8px;')).toHaveLength(0);
    expect(offGrid('  margin-top: 1px;')).toHaveLength(0);
    expect(offGrid('  margin: -1px;')).toHaveLength(0);
  });
});

describe('satır içi stil (çıta): sayı yalnızca azalabilir', () => {
  /** Yeni stil için önce yardımcı/bileşen sınıfı düşün (ui.css sonundaki .qc-m-0, .qc-text-2…). Düşürürsen bu sayıyı da düşür. */
  const MAX_INLINE_STYLES = 83;

  it('bileşenlerdeki style={{…}} sayısı sınırı aşmaz', () => {
    const count = components.reduce((sum, f) => sum + (read(f).match(/style=\{\{/g)?.length ?? 0), 0);
    expect(count, 'yeni satır içi stil eklendi: sınıfa taşı ya da gerekçeyle sınırı güncelle').toBeLessThanOrEqual(MAX_INLINE_STYLES);
  });
});

describe('sınıf adları: kullanılan her qc- sınıfının stili vardır', () => {
  const webCss = readFileSync(join(SRC, '../../../apps/web/src/network-inspector.css'), 'utf-8');
  const defined = new Set([...(uiCss + webCss).matchAll(/\.(qc-[\w-]+)/g)].map((m) => m[1]));
  /** className değerindeki sınıflar; `qc-x${…}` gibi dinamik devamı olan ad da tam sınıftır (boşlukla devam eder). */
  const classNames = (src: string) =>
    [...src.matchAll(/className=(?:"([^"]*)"|\{([^\n]*))/g)].flatMap((m) => [...(m[1] ?? m[2]!).matchAll(/qc-[\w-]+/g)].map((c) => c[0]));

  it('bileşenlerde stili olmayan sınıf yok', () => {
    const bad = components.flatMap((f) => classNames(read(f)).filter((c) => !defined.has(c)).map((c) => `${f}: ${c}`));
    expect(bad).toEqual([]);
  });

  it('taramanın kendisi: düz, şablonlu ve koşullu sınıf adlarını okur', () => {
    expect(classNames('<a className="qc-a qc-b" />')).toEqual(['qc-a', 'qc-b']);
    expect(classNames("<a className={`qc-c${on ? ' qc-d' : ''}`} />")).toEqual(['qc-c', 'qc-d']);
    expect(classNames("<a className={on ? 'qc-e' : undefined} />")).toEqual(['qc-e']);
    expect(defined.has('qc-btn')).toBe(true);
    expect(defined.has('qc-olmayan')).toBe(false);
  });
});

describe('renk disiplini (AGENTS.md §4.2): sabit hex/rgb yalnızca tokens.css içinde', () => {
  it('ui.css sabit renk içermez', () => {
    const bad = lines(uiCss).filter(({ text }) => /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/.test(text));
    expect(bad, `ui.css sabit renk: ${JSON.stringify(bad)}`).toEqual([]);
  });

  it('bileşenler (tsx) sabit hex renk içermez', () => {
    const bad = components.flatMap((f) =>
      lines(read(f))
        .filter(({ text }) => /['"`]#[0-9a-fA-F]{3,8}['"`]|#[0-9a-fA-F]{6}\b/.test(text))
        .map(({ n, text }) => `${f}:${n} ${text.trim()}`),
    );
    expect(bad).toEqual([]);
  });
});

describe('klavye odağı', () => {
  it('global :focus-visible kuralı tüm etkileşimli öğeleri kapsar (a, button, input, select, textarea, [tabindex]) ve çift halka kullanır', () => {
    const block = /([^{}]*:focus-visible[^{}]*)\{([^}]*--focus-ring[^}]*)\}/.exec(uiCss);
    expect(block, ':focus-visible kuralı --focus-ring kullanmalı').not.toBeNull();
    for (const sel of ['a', 'button', 'input', 'select', 'textarea', '[tabindex]']) {
      expect(block![1], `${sel}:focus-visible eksik`).toContain(`${sel}:focus-visible`);
    }
    expect(block![2], 'çift halkalı odak için --focus-ring-gap kullanılmalı').toContain('--focus-ring-gap');
    expect(tokensCss.match(/--focus-ring-gap:/g)?.length).toBeGreaterThanOrEqual(2); // Light + Dark
  });

  it('outline: none kullanılmaz (odak göstergesi kaybolmasın)', () => {
    expect(lines(uiCss).filter(({ text }) => /outline:\s*none/.test(text))).toEqual([]);
  });
});

describe('boşluk, hareket ve katman (z-index) tokenları', () => {
  it('boşluk ölçeği (--space-*) artan sırada tanımlıdır', () => {
    const spaces = ['1', '2', '3', '4', '5', '6', '8'].map((k) => {
      const m = new RegExp(`--space-${k}:\\s*([0-9.]+)px`).exec(tokensCss);
      expect(m, `--space-${k} tanımlı olmalı`).not.toBeNull();
      return Number(m![1]);
    });
    expect([...spaces].sort((a, b) => a - b)).toEqual(spaces);
    expect(new Set(spaces).size).toBe(spaces.length);
  });

  it('hareket süreleri (--dur-fast, --dur-base) tanımlı ve ≤ 200ms (SKILL.md §7)', () => {
    for (const key of ['fast', 'base']) {
      const m = new RegExp(`--dur-${key}:\\s*([0-9]+)ms`).exec(tokensCss);
      expect(m, `--dur-${key} tanımlı olmalı`).not.toBeNull();
      expect(Number(m![1])).toBeLessThanOrEqual(200);
    }
    expect(tokensCss).toContain('--dur-ease:');
  });

  it('sonsuz döngü yalnızca canlı kayıt noktası, iskelet ve ağ isteği bekleme göstergesinde; göstergeler reduced-motion altında durur (SKILL.md §7)', () => {
    const ALLOWED = ['.qc-live-dot', '.qc-skeleton-line', '.qc-spin'];
    const users = [...uiCss.matchAll(/([^{}]+)\{([^{}]*animation:[^;{}]*infinite[^{}]*)\}/g)].map((x) =>
      x[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim(),
    );
    expect(users.length).toBeGreaterThan(0);
    for (const sel of users) expect(ALLOWED, `sonsuz animasyon izinli değil: ${sel}`).toContain(sel);
    // Dönen gösterge 0,01 ms'lik süre kısaltmasıyla titrer: reduced-motion altında açıkça durdurulur
    expect(reducedMotionStoppedSelectors()).toContain('.qc-spin');
  });

  it('"an" hareketi (--dur-moment) ≤ 400ms; yalnızca mühür, kayıt daveti, canlı nokta yanması ve AI değişiklik vurgusu kullanır ve yalnızca transform/opacity oynatır (SKILL.md §7)', () => {
    const m = /--dur-moment:\s*([0-9]+)ms/.exec(tokensCss);
    expect(m, '--dur-moment tanımlı olmalı').not.toBeNull();
    expect(Number(m![1])).toBeLessThanOrEqual(400);
    expect(tokensCss).toContain('--ease-spring: linear(');
    // --dur-moment yalnızca izinli seçicilerde kullanılır (olay başına bir kez oynayan an animasyonları)
    const ALLOWED = ['.qc-seal-end.is-new', '.qc-rec-mark::after', '.qc-live-dot.is-new::after', '.is-ai-changed::after'];
    const rules = [...uiCss.matchAll(/([^{}]+)\{([^{}]*var\(--dur-moment\)[^{}]*)\}/g)].map((x) => ({
      sel: x[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim(),
      body: x[2]!,
    }));
    for (const { sel } of rules) expect(ALLOWED, `--dur-moment kullanan seçici izinli değil: ${sel}`).toContain(sel);
    expect(rules.map((r) => r.sel).sort()).toEqual([...ALLOWED].sort());
    for (const { sel, body } of rules) {
      // An sonsuz değildir, tek sefer oynar; keyframe'i yalnızca transform/opacity içerir
      expect(body, `${sel} sonsuz olamaz`).not.toMatch(/infinite/);
      const name = /animation:\s*([a-z0-9-]+)\s/.exec(body)?.[1];
      expect(name, `${sel} animasyon adı`).toBeTruthy();
      const kf = new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(uiCss);
      expect(kf, `${name} keyframes tanımlı olmalı`).not.toBeNull();
      const props = [...kf![1]!.matchAll(/([a-z-]+)\s*:/g)].map((x) => x[1]);
      for (const p of props) expect(['transform', 'opacity'], `${name} keyframe özelliği: ${p}`).toContain(p);
    }
    // Gecikmeli davet, reduced-motion altında gecikme boyunca halkayı göstermesin: tamamen kapanır
    const stoppedSelectors = reducedMotionStoppedSelectors();
    expect(stoppedSelectors).toContain('.qc-rec-mark::after');
    // AI değişiklik vurgusu bilgi taşımaz: reduced-motion altında 0,01 ms'lik bir yanıp sönme bile kalmaz
    expect(stoppedSelectors).toContain('.is-ai-changed::after');
  });

  it('kayıt düğmesi etkileşime tepki verir: üzerine gelince/odakta nokta dolar, basınca düğme içe çöker (yalnızca transform)', () => {
    const rule = (sel: string) => {
      const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|\\n|,\\s*)${esc}\\s*(?:,[^{]*)?\\{([^}]*)\\}`).exec(uiCss)?.[1];
    };
    expect(rule('.qc-rec-mark::before'), 'iç nokta geçişi').toMatch(/transition:\s*transform var\(--dur-(fast|base)\)/);
    expect(rule('.qc-rec-btn:hover:not(:disabled) .qc-rec-mark::before'), 'hover').toMatch(/transform:\s*scale\(1\)/);
    expect(rule('.qc-rec-btn:focus-visible .qc-rec-mark::before'), 'odak').toMatch(/transform:\s*scale\(1\)/);
    expect(rule('.qc-rec-btn:active:not(:disabled)'), 'basma').toMatch(/transform:\s*scale\(0\.98\)/);
  });

  it('adım geçişi (Dalga F): tamamlanan çizgi soldan dolar, geri dönülünce çekilir; yalnızca transform ve ≤ 200 ms', () => {
    const body = (sel: string) => {
      const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(uiCss)?.[1];
    };
    // Çizgi: gri iz (::before) sabit; vurgu dolgusu (::after) tamamlanınca soldan sağa ölçeklenir
    const fill = body('.qc-stepper-li:not(:last-child)::after');
    expect(fill, 'dolgu katmanı').toBeTruthy();
    expect(fill).toMatch(/transform:\s*scaleX\(0\)/);
    expect(fill).toMatch(/transform-origin:\s*left/);
    expect(fill).toMatch(/transition:\s*transform var\(--dur-base\)/);
    expect(body('.qc-stepper-li.is-done:not(:last-child)::after')).toMatch(/transform:\s*scaleX\(1\)/);
    // Tamamlanan çizgi artık arka planı boyamaz (boyarsa dolgu görünmeden anında yeşil olurdu)
    expect(body('.qc-stepper-li.is-done:not(:last-child)::before')).toBeUndefined();

  });

  it('katman (z-index) tokenları artan sırada tanımlı ve ui.css ham sayısal z-index içermez', () => {
    const layers = ['bar', 'tooltip', 'modal', 'toast'].map((k) => {
      const m = new RegExp(`--z-${k}:\\s*([0-9]+)`).exec(tokensCss);
      expect(m, `--z-${k} tanımlı olmalı`).not.toBeNull();
      return Number(m![1]);
    });
    expect([...layers].sort((a, b) => a - b)).toEqual(layers);
    expect(new Set(layers).size).toBe(layers.length);

    const rawZ = lines(uiCss).filter(({ text }) => /z-index:\s*\d+/.test(text));
    expect(rawZ, `ham sayısal z-index: ${JSON.stringify(rawZ)}`).toEqual([]);
  });
});

describe('etiket dili (B yönü)', () => {
  it('ui.css büyük harfli, aralıklı etiket (text-transform: uppercase) kullanmaz', () => {
    const bad = lines(uiCss).filter(({ text }) => /text-transform:\s*uppercase/.test(text));
    expect(bad, `büyük harfli etiket: ${JSON.stringify(bad)}`).toEqual([]);
  });
});

describe('DESIGN.md renk tablosu tokens.css ile eşleşir', () => {
  const designMd = readFileSync(join(SRC, '..', '..', '..', 'DESIGN.md'), 'utf-8');
  const darkStart = tokensCss.indexOf("html[data-theme='dark']");
  const light = tokensCss.slice(0, darkStart);
  const dark = tokensCss.slice(darkStart);
  const valueOf = (block: string, token: string) =>
    new RegExp(`${token}:\\s*([^;]+);`).exec(block)?.[1]?.trim().toLowerCase();

  const rows = designMd
    .split('\n')
    .filter((l) => l.startsWith('|') && l.includes('`--'))
    .map((l) => l.split('|').map((c) => c.trim()));

  it('tabloda en az 5 katman satırı vardır', () => {
    expect(rows.length).toBeGreaterThanOrEqual(5);
  });

  it.each(rows.map((r) => [r[1], r]))('%s satırındaki açık/koyu değerler güncel', (_name, r) => {
    const tokens = [...r[2]!.matchAll(/`(--[a-z-]+)`/g)].map((m) => m[1]!);
    const lightVals = [...r[3]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.replace(/\s/g, '').toLowerCase());
    const darkVals = [...r[4]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.replace(/\s/g, '').toLowerCase());
    tokens.forEach((t, i) => {
      expect(valueOf(light, t)?.replace(/\s/g, ''), `${t} (açık)`).toBe(lightVals[i]);
      expect(valueOf(dark, t)?.replace(/\s/g, ''), `${t} (koyu)`).toBe(darkVals[i]);
    });
  });
});
