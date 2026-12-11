import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { TeamConfigSchema, type EvidenceBundle } from '@qa-copilot/core';
import { redactEvidenceBundle } from '@qa-copilot/redaction';
import exampleTeamConfig from '../../../../config/team-config.example.json';
import {
  JiraRestClient,
  buildDraftFromBundle,
  buildJiraSubmissionPayload,
  createEvidenceZip,
  formatFindingJson,
  formatJiraCloudMarkdown,
  formatJiraWikiMarkup,
  formatPlainText,
  formatStandardMarkdown,
  parseCreateMetaDc9,
  resolveJiraFields,
  serializeJiraFieldValue,
  validateResolvedFields,
  type JiraFetchLike,
} from '../index.js';

function createSampleBundle(): EvidenceBundle {
  return {
    id: 'b-jira-1',
    createdAt: '2026-12-03T18:30:00.000Z',
    channel: 'web',
    environment: {
      platform: 'web',
      browser: 'Chrome 131',
      os: 'macOS 15',
      device: 'iPhone 15',
      appVersion: '2.14.0',
      url: 'https://shop.test.internal/checkout',
    },
    userNote: 'KAMPANYA50 uygulayınca sepet toplamı değişmedi (ahmet@test.internal)',
    steps: [
      { id: 's1', timestamp: '14:20:03', action: 'input', label: 'Kupon alanına "KAMPANYA50" girildi' },
      { id: 's2', timestamp: '14:20:06', action: 'click', label: '"Kuponu Uygula" butonuna tıklandı' },
    ],
    networkErrors: [
      {
        id: 'n1',
        timestamp: '14:20:07',
        method: 'POST',
        url: 'https://shop.test.internal/api/cart/coupon',
        status: 500,
        durationMs: 412,
        requestHeaders: { Authorization: 'Bearer sample-value-for-test' },
        responseBody: '{"error":"NullPointerException","traceId":"tr-991a"}',
      },
    ],
    consoleErrors: [
      {
        id: 'c1',
        timestamp: '14:20:07',
        level: 'error',
        message: 'TypeError: Cannot read properties of undefined',
        source: 'checkout.bundle.js',
      },
    ],
    files: [
      {
        id: 'f1',
        name: 'screenshot.png',
        mimeType: 'image/png',
        sizeBytes: 68,
        kind: 'screenshot',
        dataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      },
    ],
    noiseFilteredCount: 38,
  };
}

it.each([
  '"CVV" gizli alanı engellendi (değer okunmadı)',
  'CVV alanı otomatik engellendi (değer okunmadı)',
  'CVV alanı engellendi',
])('gizli alan adımını değer içermeyen bir yeniden üretme yönergesine dönüştürür (%s)', (label) => {
  const bundle = createSampleBundle();
  bundle.steps = [
    { id: 'sensitive', timestamp: '14:20:07', action: 'sensitive-input-blocked', label, masked: true },
    { id: 'next', timestamp: '14:20:08', action: 'click', label: '"Öde" düğmesine tıklandı' },
  ];
  const { sanitized, report } = redactEvidenceBundle(bundle);
  const draft = buildDraftFromBundle(sanitized, report);
  expect(draft.stepsToReproduce).toEqual(['"CVV" alanını doldur (değer kaydedilmedi)', '"Öde" düğmesine tıklandı']);
  expect(formatStandardMarkdown(draft)).not.toContain('gizli alanı engellendi');
});

it('girilen değer adımı ve yıldızlı gizli alan adımı rapora olduğu gibi girer', () => {
  const bundle = createSampleBundle();
  bundle.steps = [
    { id: 's1', timestamp: '14:20:06', action: 'input', label: "Ad alanına 'Ayşe' değeri girildi" },
    { id: 's2', timestamp: '14:20:07', action: 'sensitive-input-blocked', label: "Şifre alanına '*****' değeri girildi", masked: true },
  ];
  const { sanitized, report } = redactEvidenceBundle(bundle);
  expect(buildDraftFromBundle(sanitized, report).stepsToReproduce).toEqual([
    "Ad alanına 'Ayşe' değeri girildi", "Şifre alanına '*****' değeri girildi",
  ]);
});

describe('@qa-copilot/jira-kit — Araç-Agnostik Bulgu Formatları, Jira Wiki & .zip Paketi', () => {
  it('kısa ton son tetikleme adımını korur ve gerçekleşen sonucu kısaltır', () => {
    const bundle = createSampleBundle();
    bundle.steps.push({ id: 's3', timestamp: '14:20:07', action: 'click', label: 'Ödemeyi onayla' });
    const { sanitized, report } = redactEvidenceBundle(bundle);
    const standard = buildDraftFromBundle(sanitized, report);
    const brief = buildDraftFromBundle(sanitized, report, 'short');
    expect(brief.stepsToReproduce).toEqual(standard.stepsToReproduce);
    expect(brief.stepsToReproduce.at(-1)).toBe('Ödemeyi onayla');
    expect(brief.actualResult.length).toBeLessThan(standard.actualResult.length);
  });

  it('araç-agnostik Markdown, Düz Metin, JSON + Jira Data Center Wiki çıktılarını 0 PII sızıntıyla üretir', () => {
    const { sanitized, report } = redactEvidenceBundle(createSampleBundle());
    const draft = buildDraftFromBundle(sanitized, report);
    const stdMd = formatStandardMarkdown(draft);
    const plain = formatPlainText(draft);
    const json = formatFindingJson(draft);
    const wiki = formatJiraWikiMarkup(draft);
    const cloudMd = formatJiraCloudMarkdown(draft);

    expect(stdMd).toContain('## [WEB] POST /api/cart/coupon HTTP 500 hatası');
    expect(stdMd).toContain('**Bulgu Türü:** Fonksiyonel Bulgu');
    expect(plain).toContain('YENİDEN ÜRETME ADIMLARI');
    expect(JSON.parse(json).title).toBe(draft.title);
    // Jira Cloud Markdown, Data Center Wiki ile aynı Jira düzenini izler (genel Markdown raporundan ayrı)
    expect(cloudMd).toContain('### Tekrarlama adımları');
    expect(cloudMd).not.toMatch(/^\|/m); // tablo satırı yok

    // Jira DC Wiki
    // Wiki'de [WEB] bir sayfa bağlantısı sayılır; kaçışlanmış olması doğru davranıştır
    expect(wiki).toContain('h2. \\[WEB\\] POST /api/cart/coupon HTTP 500 hatası');
    expect(wiki).not.toMatch(/^\|/m); // açıklamada tablo yok
    expect(wiki).toContain('* *Ortam adresi:* https://shop.test.internal');
    expect(wiki).toContain('{code:json}');

    for (const out of [stdMd, plain, json, wiki]) {
      expect(out).not.toContain('ahmet@test.internal');
      expect(out).not.toContain('sample-value-for-test');
      // Wiki'de köşeli parantezler kaçışlanır (\[...\]); yer tutucunun kendisi her formatta bulunmalı
      expect(out).toContain('REDACTED:EMAIL_1');
    }
  });

  it('triyajın seçtiği ağ hatasını raporda öne çıkarır ve diğer hataları pakette korur', () => {
    const bundle: EvidenceBundle = {
      ...createSampleBundle(),
      userNote: 'Ödeme tamamlanmadı.',
      steps: [],
      consoleErrors: [],
      files: [],
      networkErrors: [
        {
          id: 'catalog-error', timestamp: '14:20:01', method: 'GET', status: 404,
          url: 'https://shop.example.test/api/recommendations',
          responseHeaders: { 'x-request-id': 'catalog-request' },
        },
        {
          id: 'payment-error', timestamp: '14:20:07', method: 'POST', status: 503,
          url: 'https://shop.example.test/api/checkout/payment',
          responseHeaders: { 'x-request-id': 'payment-request' },
          responseBody: '{"error":"PAYMENT_TIMEOUT","email":"tester@example.test"}',
        },
      ],
    };
    const { sanitized, report } = redactEvidenceBundle(bundle);
    const draft = buildDraftFromBundle(sanitized, report);

    expect(draft.title).toBe('[WEB] POST /api/checkout/payment HTTP 503 hatası');
    expect(draft.actualResult).toContain('POST /api/checkout/payment isteği HTTP 503 döndü');
    expect(draft.stepsToReproduce[0]).toContain('POST https://shop.example.test/api/checkout/payment');
    // Seçilen hata adresiyle anlatılır; dahili kanıt kimliği rapor metnine girmez (bağ `evidenceRefs`'te)
    expect(draft.triageReasoning).toContain('POST https://shop.example.test/api/checkout/payment isteği');
    expect(draft.triageReasoning).not.toContain('payment-error');
    expect(draft.evidenceRefs).toEqual(['catalog-error', 'payment-error']);

    const zip = unzipSync(createEvidenceZip(sanitized, draft, report));
    const exported = JSON.parse(strFromU8(zip['finding-report.json']!)) as typeof draft;
    expect(exported.title).toBe(draft.title);
    expect(JSON.parse(exported.technicalEvidenceJson!)).toMatchObject({
      networkError: {
        url: 'https://shop.example.test/api/checkout/payment',
        status: 503,
        correlationIds: { 'x-request-id': 'payment-request' },
        responsePreview: expect.stringContaining('[REDACTED:EMAIL'),
      },
    });
    expect(exported.technicalEvidenceJson).not.toContain('tester@example.test');
    const archivedErrors = JSON.parse(strFromU8(zip['network-errors-redacted.json']!)) as EvidenceBundle['networkErrors'];
    expect(archivedErrors.map((error) => error.id)).toEqual(['catalog-error', 'payment-error']);

    const preferred = buildDraftFromBundle(sanitized, report, 'standard', 0);
    expect(preferred.title).toBe('[WEB] GET /api/recommendations HTTP 404 hatası');
    expect(preferred.actualResult).toContain('HTTP 404 döndü');
    expect(preferred.triageReasoning).toContain('GET https://shop.example.test/api/recommendations isteği');
    expect(preferred.triageReasoning).not.toContain('catalog-error');
    expect(preferred.severity).toBe('medium');
    expect(JSON.parse(preferred.technicalEvidenceJson!)).toMatchObject({
      networkError: { correlationIds: { 'x-request-id': 'catalog-request' } },
    });
    expect(preferred.evidenceRefs).toEqual(draft.evidenceRefs);
    expect(buildDraftFromBundle(sanitized, report, 'standard', 2)).toEqual(draft);
  });

  it('araç-agnostik çekirdek .zip (md/txt/json) ve opsiyonel Jira Wiki dosyalarını oluşturur', () => {
    const { sanitized, report } = redactEvidenceBundle(createSampleBundle());
    const draft = buildDraftFromBundle(sanitized, report);

    const generalZip = unzipSync(createEvidenceZip(sanitized, draft, report, { includeJiraArtifacts: false }));
    expect(Object.keys(generalZip)).toContain('finding-report.md');
    expect(Object.keys(generalZip)).toContain('finding-report.txt');
    expect(Object.keys(generalZip)).toContain('finding-report.json');
    expect(Object.keys(generalZip)).not.toContain('jira-wiki-markup.txt');

    const fullZip = unzipSync(createEvidenceZip(sanitized, draft, report));
    expect(Object.keys(fullZip)).toContain('jira-wiki-markup.txt');
    expect(Object.keys(fullZip)).toContain('screenshot-redacted-1.png');
    expect(strFromU8(fullZip['finding-report.md']!)).not.toContain('ahmet@test.internal');
  });
});

describe('Yerel ön değerlendirme metni dahili kanıt kimliği taşımaz', () => {
  // Kimlik ("n1", "har-3") Jira okuru için anlamsızdır; kanıtla bağ yapısal `evidenceRefs` alanında kalır
  const allFormats = (draft: ReturnType<typeof buildDraftFromBundle>) =>
    [formatStandardMarkdown(draft), formatPlainText(draft), formatJiraWikiMarkup(draft), formatJiraCloudMarkdown(draft)].join('\n');

  it('ağ hatasında metin ve dört rapor biçimi kimliği içermez; bağ evidenceRefs ile korunur', () => {
    const { sanitized, report } = redactEvidenceBundle(createSampleBundle());
    const draft = buildDraftFromBundle(sanitized, report);
    expect(draft.triageReasoning).toContain('POST https://shop.test.internal/api/cart/coupon isteği');
    expect(draft.triageReasoning).not.toMatch(/\((n1|c1)\)/);
    expect(allFormats(draft)).not.toMatch(/\((n1|c1)\)/);
    expect(draft.evidenceRefs).toContain('n1');
  });

  it('yalnız konsol hatasında da kimlik metne girmez; mesaj korunur', () => {
    const bundle = createSampleBundle();
    bundle.networkErrors = [];
    const { sanitized, report } = redactEvidenceBundle(bundle);
    const draft = buildDraftFromBundle(sanitized, report);
    expect(draft.triageReasoning).toContain('TypeError: Cannot read properties of undefined');
    expect(draft.triageReasoning).not.toContain('(c1)');
    expect(allFormats(draft)).not.toContain('(c1)');
    expect(draft.evidenceRefs).toContain('c1');
  });
});

describe('@qa-copilot/jira-kit — Dinamik Proje & Bulgu Türü Customfield Motoru', () => {
  const cfg = TeamConfigSchema.parse(exampleTeamConfig);
  const payProject = cfg.jira!.projects.find((p) => p.projectKey === 'DEMO')!;
  const mobProject = cfg.jira!.projects.find((p) => p.projectKey === 'MOBILE')!;

  it('ekip profili/kuralı/koşulu alanı zorunlu yapmaz: yalnızca öne çıkarır, gönderimi engellemez', () => {
    const { sanitized, report } = redactEvidenceBundle(createSampleBundle());
    const draft = buildDraftFromBundle(sanitized, report);

    const funcRule = payProject.findingTypeRules.find((r) => r.id === 'pay-functional')!;
    const regRule = payProject.findingTypeRules.find((r) => r.id === 'pay-regression')!;
    const promoted = (r: ReturnType<typeof resolveJiraFields>) =>
      r.visibleOptionalFields.filter((f) => f.visibility === 'always').map((f) => f.id);

    // Fonksiyonel: kural "zorunlu" dese de Jira istemiyorsa engel yok; alan öne çıkar, Regresyon döngüsü gizli
    const funcResolved = resolveJiraFields({ draft, bundle: sanitized, projectProfile: payProject, findingRule: funcRule });
    expect(funcResolved.visibleRequiredFields).toEqual([]);
    expect(promoted(funcResolved)).toContain('customfield_10401');
    expect(funcResolved.visibleOptionalFields.map((f) => f.id)).not.toContain('customfield_10502');
    expect(validateResolvedFields(funcResolved, {})).toEqual([]);
    // Öne çıkan alanlar listenin başında
    const firstNonPromoted = funcResolved.visibleOptionalFields.findIndex((f) => f.visibility !== 'always');
    const lastPromoted = funcResolved.visibleOptionalFields.map((f) => f.visibility).lastIndexOf('always');
    expect(firstNonPromoted === -1 || lastPromoted < firstNonPromoted).toBe(true);

    // Regresyon: alanlar öne çıkar; varsayılan ve otomatik doldurma korunur
    const regResolved = resolveJiraFields({ draft, bundle: sanitized, projectProfile: payProject, findingRule: regRule });
    expect(promoted(regResolved)).toEqual(expect.arrayContaining(['versions', 'customfield_10502', 'customfield_10503']));
    expect(regResolved.values['customfield_10301']).toBe('Pre-Prod');
    expect(regResolved.values['versions']).toEqual(['2.14.0']);

    // Koşul (Ortam = Prod) alanı görünür kılar ama zorunlu yapmaz
    const prodResolved = resolveJiraFields({
      draft,
      bundle: sanitized,
      projectProfile: payProject,
      findingRule: regRule,
      currentValues: { customfield_10301: 'Prod' },
      touchedFieldIds: new Set(['customfield_10301']),
    });
    expect(promoted(prodResolved)).toContain('customfield_10900');
    expect(validateResolvedFields(prodResolved, {})).toEqual([]);

    // İlişkili kayıt boşsa engel yok; girildiyse biçim denetlenir (küçük harf de kabul)
    expect(validateResolvedFields(funcResolved, { 'İlgili Story': 'pay-12' })).toEqual([]);
    expect(validateResolvedFields(funcResolved, { 'İlgili Story': 'yanlis' }).map((e) => e.fieldId)).toEqual([
      'link:İlgili Story',
    ]);

    // Farklı proje (MOB): kendi alan seti öne çıkar
    const mobResolved = resolveJiraFields({ draft, bundle: sanitized, projectProfile: mobProject, findingRule: mobProject.findingTypeRules[0] });
    expect(promoted(mobResolved)).toEqual(expect.arrayContaining(['customfield_20101', 'customfield_20102', 'customfield_20103']));
  });

  it('canlı createmeta.required=true alanı team-config hiddenFields tarafından ASLA gizlenemez', () => {
    const { sanitized, report } = redactEvidenceBundle(createSampleBundle());
    const draft = buildDraftFromBundle(sanitized, report);

    const createMeta = parseCreateMetaDc9('PAY', '10004', 'Bug', [
      {
        fieldId: 'customfield_10502',
        name: 'Regresyon Döngüsü',
        required: true,
        schema: { type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
        allowedValues: [{ id: '901', value: 'Sprint Regresyon' }],
      },
    ]);

    // pay-functional kuralında customfield_10502 hiddenFields içindedir ama createmeta zorunlu kıldığı için görünür kalmalı!
    const funcRule = payProject.findingTypeRules.find((r) => r.id === 'pay-functional')!;
    const resolved = resolveJiraFields({
      draft,
      bundle: sanitized,
      projectProfile: payProject,
      findingRule: funcRule,
      createMeta,
    });
    expect(resolved.visibleRequiredFields.map((f) => f.id)).toContain('customfield_10502');
  });

  it('tüm Jira wire-format alan tiplerini doğru serileştirir (priority, select, checkbox, cascading, version, labels, user)', () => {
    expect(
      serializeJiraFieldValue(
        { id: 'priority', label: 'Priority', type: 'select', required: false, visibility: 'optional', order: 1, jiraSchema: { type: 'priority', system: 'priority' } },
        'High',
        'data-center',
      ),
    ).toEqual({ name: 'High' });

    expect(
      serializeJiraFieldValue(
        { id: 'customfield_1', label: 'Kat', type: 'select', required: false, visibility: 'optional', order: 1, options: [{ id: '101', value: 'Regresyon' }] },
        'Regresyon',
        'data-center',
      ),
    ).toEqual({ id: '101' });

    expect(
      serializeJiraFieldValue(
        { id: 'customfield_2', label: 'Platform', type: 'checkbox', required: false, visibility: 'optional', order: 1 },
        ['iOS', 'Android'],
        'data-center',
      ),
    ).toEqual([{ value: 'iOS' }, { value: 'Android' }]);

    expect(
      serializeJiraFieldValue(
        { id: 'customfield_3', label: 'Modül', type: 'cascading-select', required: false, visibility: 'optional', order: 1 },
        { parent: 'Ödeme', child: '3D Secure' },
        'data-center',
      ),
    ).toEqual({ value: 'Ödeme', child: { value: '3D Secure' } });

    expect(
      serializeJiraFieldValue(
        { id: 'labels', label: 'Etiketler', type: 'labels', required: false, visibility: 'optional', order: 1 },
        'payment 3ds, kupon',
        'data-center',
      ),
    ).toEqual(['payment_3ds', 'kupon']);

    expect(
      serializeJiraFieldValue(
        { id: 'assignee', label: 'Atanan', type: 'user', required: false, visibility: 'optional', order: 1 },
        'o.ucar',
        'data-center',
      ),
    ).toEqual({ name: 'o.ucar' });

    expect(
      serializeJiraFieldValue(
        { id: 'assignee', label: 'Atanan', type: 'user', required: false, visibility: 'optional', order: 1 },
        'acc-55',
        'cloud',
      ),
    ).toEqual({ accountId: 'acc-55' });
  });
});

describe('@qa-copilot/jira-kit — JiraRestClient (DC 9.x/8.x createmeta + 3 Fazlı Aktarım & Kısmi Hata Kurtarma)', () => {
  it('createmeta 9.x 404 döndüğünde otomatik 8.x fallback kullanır', async () => {
    const fetchMock = vi.fn<JiraFetchLike>(async (url) => {
      const u = String(url);
      if (u.includes('/createmeta/PAY/issuetypes')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          projects: [
            {
              key: 'PAY',
              issuetypes: [
                {
                  id: '10004',
                  name: 'Bug',
                  fields: {
                    customfield_10301: {
                      name: 'Test Ortamı',
                      required: true,
                      schema: { type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
                      allowedValues: [{ id: '1', value: 'Test' }],
                    },
                  },
                },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    });

    const client = new JiraRestClient({
      target: 'data-center',
      baseUrl: 'https://jira.kurum.internal',
      pat: 'sample-pat-for-test',
      fetchImpl: fetchMock,
    });

    const snap = await client.fetchCreateMeta('PAY', 'Bug');
    expect(snap.apiFlavor).toBe('dc-8x-fallback');
    expect(snap.fields[0]?.id).toBe('customfield_10301');
  });

  it('3 fazlı aktarımda issue oluşup ek yükleme 500 verirse status=partial döner ve retry yeni kayıt açmaz', async () => {
    let attachmentAttempt = 0;
    const fetchMock = vi.fn<JiraFetchLike>(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/rest/api/2/issue')) {
        return new Response(JSON.stringify({ key: 'PAY-4821' }), { status: 201 });
      }
      if (u.endsWith('/attachments')) {
        expect((init?.headers as Record<string, string>)['X-Atlassian-Token']).toBe('no-check');
        attachmentAttempt++;
        return attachmentAttempt === 1
          ? new Response('Temp error', { status: 500 })
          : new Response(JSON.stringify([{ id: 'att-1' }]), { status: 200 });
      }
      if (u.endsWith('/rest/api/2/issueLink')) {
        return new Response('', { status: 201 });
      }
      if (u.includes('?fields=')) return new Response(JSON.stringify({ fields: { attachment: [] } }));
      return new Response('OK', { status: 200 });
    });

    const { sanitized, report } = redactEvidenceBundle(createSampleBundle());
    const draft = buildDraftFromBundle(sanitized, report);
    const resolved = resolveJiraFields({ draft, bundle: sanitized });
    const payload = buildJiraSubmissionPayload({
      target: 'data-center',
      projectKey: 'PAY',
      draft,
      resolved,
      attachments: [
        {
          id: 'a1',
          filename: 'screenshot-redacted.png',
          mimeType: 'image/png',
          base64Content: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          sizeBytes: 68,
        },
      ],
      issueLinks: [{ targetIssueKey: 'PAY-1420', linkTypeName: 'Relates', direction: 'outward' }],
    });

    const client = new JiraRestClient({
      target: 'data-center',
      baseUrl: 'https://jira.kurum.internal',
      pat: 'sample-pat-for-test',
      fetchImpl: fetchMock,
    });

    const first = await client.submitIssue(payload);
    expect(first.status).toBe('partial');
    expect(first.issueKey).toBe('PAY-4821');
    expect(first.attachmentResults[0]?.ok).toBe(false);
    expect(first.linkResults[0]?.ok).toBe(true);

    // Retry: yalnızca başarısız ek yeniden denenir — POST /issue ikinci kez çağrılmaz!
    const retried = await client.retryArtifacts('PAY-4821', payload.attachments, []);
    expect(retried.status).toBe('created');
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/rest/api/2/issue'))).toHaveLength(1);
  });
});
