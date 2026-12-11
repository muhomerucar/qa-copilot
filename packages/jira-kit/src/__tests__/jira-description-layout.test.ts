import { describe, expect, it } from 'vitest';
import {
  FindingReportSchema,
  formatJiraCloudAdf,
  formatJiraCloudMarkdown,
  formatJiraWikiMarkup,
  formatPlainText,
  formatStandardMarkdown,
  privacySentence,
  environmentParts,
  splitEnvironmentSummary,
  type FindingReport,
} from '../index.js';

function draft(overrides: Partial<FindingReport> = {}): FindingReport {
  return FindingReportSchema.parse({
    title: '[WEB] Ödeme sayfasında HTTP 500 hatası',
    findingCategory: 'functional',
    severity: 'high',
    suspectedLayer: 'backend',
    triageReasoning: 'POST /api/pay isteği HTTP 500 döndü.',
    environmentSummary: 'Chrome 131, macOS 15, 1440×900, https://staging.example.test:8443/odeme?adim=2',
    preconditions: [],
    stepsToReproduce: ['Sepete git.', 'Ödeme butonuna tıkla.'],
    expectedResult: 'Ödeme onay ekranı açılmalıdır.',
    actualResult: 'HTTP 500 hatası döndü.',
    missingInformation: [],
    evidenceRefs: [],
    redactionsApplied: 2,
    ...overrides,
  });
}

describe('splitEnvironmentSummary — ortamın kök adresi (base URL) ayrı verilir', () => {
  it('adresli ortamda kök adres, sayfa ve tarayıcı/cihaz bilgisi ayrılır', () => {
    expect(splitEnvironmentSummary('Chrome 131, macOS 15, 1440×900, https://staging.example.test:8443/odeme?adim=2')).toEqual({
      baseUrl: 'https://staging.example.test:8443',
      pageUrl: 'https://staging.example.test:8443/odeme?adim=2',
      details: 'Chrome 131, macOS 15, 1440×900',
    });
  });

  it('önceki sürümde saklanan orta noktalı satır aynı parçalara ayrılır; kopyaya orta nokta taşınmaz', () => {
    const old = 'Chrome 131 · macOS 15 · 1440×900 · https://staging.example.test:8443/odeme?adim=2';
    expect(splitEnvironmentSummary(old)).toEqual(splitEnvironmentSummary(old.replaceAll(' · ', ', ')));
    expect(environmentParts(old)).toEqual(['Chrome 131', 'macOS 15', '1440×900', 'https://staging.example.test:8443/odeme?adim=2']);
    expect(formatJiraWikiMarkup(draft({ environmentSummary: old }))).not.toContain('·');
  });

  it('adresteki virgül ayraç sayılmaz', () => {
    const url = 'https://shop.example.test/urun,12,kirmizi?renk=a,b';
    expect(splitEnvironmentSummary(`Chrome 131, ${url}, macOS 15`)).toEqual({ baseUrl: 'https://shop.example.test', pageUrl: url, details: 'Chrome 131, macOS 15' });
  });

  it('kök sayfada sayfa adresi tekrar edilmez', () => {
    expect(splitEnvironmentSummary('Chrome 131, http://localhost:5173/')).toEqual({
      baseUrl: 'http://localhost:5173',
      details: 'Chrome 131',
    });
  });

  it('negatif: adres yoksa (mobil/API) yalnızca cihaz bilgisi; kimlik bilgili adresten kök adres üretilmez', () => {
    expect(splitEnvironmentSummary('Pixel 8, Android 14, App 3.2.0')).toEqual({ details: 'Pixel 8, Android 14, App 3.2.0' });
    const withCreds = splitEnvironmentSummary('Chrome, https://kullanici:sifre@example.test/a');
    expect(withCreds.baseUrl).toBeUndefined();
  });
});

describe('Jira açıklama düzeni (Wiki, Cloud Markdown, ADF)', () => {
  it('Wiki: tablo yok; ortam ve ön değerlendirme açıklamanın en altında, kök adres yazılı', () => {
    const wiki = formatJiraWikiMarkup(draft());
    expect(wiki).not.toMatch(/^\|/m);
    const order = ['h3. Tekrarlama adımları', 'h3. Beklenen sonuç', 'h3. Gerçekleşen sonuç', '----', 'h3. Ortam', 'h3. Ön değerlendirme'];
    const positions = order.map((h) => wiki.indexOf(h));
    expect(positions.every((p) => p >= 0), positions.join(',')).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(wiki).toContain('* *Ortam adresi:* https://staging.example.test:8443');
    expect(wiki).toContain('* *Sayfa:* https://staging.example.test:8443/odeme?adim=2');
    expect(wiki).toContain('* *Tarayıcı ve cihaz:* Chrome 131, macOS 15, 1440×900');
    expect(wiki).toContain('* *Olası kaynak:* Sunucu veya API');
    expect(wiki).toContain('_Gizlilik: 2 kişisel bilgi paylaşılmadan önce gizlendi._');
  });

  it('anlaşılır dil: kısaltma ve teknik terim yok (S1–S4, PII, triyaj, Frontend/Backend, REDACT etiketi başlığı)', () => {
    for (const layer of ['frontend', 'backend', 'mobile', 'data', 'unknown'] as const) {
      const outputs = [
        formatJiraWikiMarkup(draft({ suspectedLayer: layer })),
        formatJiraCloudMarkdown(draft({ suspectedLayer: layer })),
        JSON.stringify(formatJiraCloudAdf(draft({ suspectedLayer: layer }))),
      ];
      for (const out of outputs) {
        expect(out).not.toMatch(/\(S[1-4]\)|PII|[Tt]riyaj|Frontend|Backend|Şüpheli Katman|Alan\|\|Değer/);
      }
    }
  });

  it('Cloud Markdown ve ADF aynı sırayı izler; adres yoksa Ortam yalnızca cihazı yazar', () => {
    const md = formatJiraCloudMarkdown(draft({ environmentSummary: 'Pixel 8, Android 14' }));
    expect(md.indexOf('### Ortam')).toBeGreaterThan(md.indexOf('### Gerçekleşen sonuç'));
    expect(md).toContain('- **Tarayıcı ve cihaz:** Pixel 8, Android 14');
    expect(md).not.toContain('Ortam adresi');

    const adf = formatJiraCloudAdf(draft());
    const headings = adf.content.filter((n) => n.type === 'heading').map((n) => n.content[0]?.text);
    expect(headings.slice(-2)).toEqual(['Ortam', 'Ön değerlendirme']);
    expect(JSON.stringify(adf)).toContain('https://staging.example.test:8443');
  });

  it('negatif: kişisel veri gizlenmediyse gizlilik satırı sayı uydurmaz', () => {
    expect(formatJiraWikiMarkup(draft({ redactionsApplied: 0 }))).toContain(
      '_Gizlilik: Paylaşılan metinde gizlenecek kişisel bilgi bulunmadı._',
    );
  });
});

describe('Adım 3 önem/olası kaynak seçimi ile taslak şeması aynı değerleri kullanır', () => {
  it('çekirdek inceleme şeması jira-kit değer kümeleriyle eşit; etiketler her değeri kapsar', async () => {
    const { FindingReviewSchema } = await import('@qa-copilot/core');
    const { BugSeveritySchema, SuspectedLayerSchema, SEVERITY_PLAIN_TR, LAYER_PLAIN_TR } = await import('../index.js');
    const shape = FindingReviewSchema.shape;
    expect(shape.severity.unwrap().unwrap().options).toEqual(BugSeveritySchema.options);
    expect(shape.suspectedLayer.unwrap().unwrap().options).toEqual(SuspectedLayerSchema.options);
    expect(Object.keys(SEVERITY_PLAIN_TR).sort()).toEqual([...BugSeveritySchema.options].sort());
    expect(Object.keys(LAYER_PLAIN_TR).sort()).toEqual([...SuspectedLayerSchema.options].sort());
  });
});

describe('Kopyalanan rapor (Markdown, düz metin) Adım 3 ve Jira ile aynı sade dili kullanır', () => {
  it('pozitif: önem, olası kaynak ve gizlilik satırları sade sözcüklerle yazılır', () => {
    const md = formatStandardMarkdown(draft());
    expect(md).toContain('- **Önem:** Yüksek');
    expect(md).toContain('- **Olası kaynak:** Sunucu veya API — POST /api/pay isteği HTTP 500 döndü.');
    expect(md).toContain('- **Gizlilik:** 2 kişisel bilgi paylaşılmadan önce gizlendi.');
    const txt = formatPlainText(draft());
    expect(txt).toContain('Önem: Yüksek');
    expect(txt).toContain('Olası kaynak: Sunucu veya API — POST /api/pay isteği HTTP 500 döndü.');
    expect(txt).toContain('Gizlilik: 2 kişisel bilgi paylaşılmadan önce gizlendi.');
  });

  it('negatif: hiçbir önem/kaynak değerinde kısaltma veya teknik terim kalmaz; gizlenen yoksa sayı uydurulmaz', () => {
    for (const severity of ['critical', 'high', 'medium', 'low'] as const) {
      for (const layer of ['frontend', 'backend', 'mobile', 'data', 'unknown'] as const) {
        for (const out of [formatStandardMarkdown(draft({ severity, suspectedLayer: layer })), formatPlainText(draft({ severity, suspectedLayer: layer }))]) {
          expect(out).not.toMatch(/\(S[1-4]\)|PII|[Tt]riyaj|Frontend|Backend|İnceleme Gerekli|Önem Derecesi/);
        }
      }
    }
    expect(privacySentence(0)).toBe('Paylaşılan metinde gizlenecek kişisel bilgi bulunmadı.');
    expect(formatPlainText(draft({ redactionsApplied: 0 }))).toContain('Gizlilik: Paylaşılan metinde gizlenecek kişisel bilgi bulunmadı.');
  });
});
