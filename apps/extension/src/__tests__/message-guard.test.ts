import {
  FINDING_LINE_MAX,
  FINDING_PRECONDITIONS_MAX,
  FINDING_REVIEW_AI_DRAFT_MAX_CHARS,
  FINDING_REVIEW_MISSING_INFO_MAX,
  FINDING_STEPS_MAX,
  MAX_NETWORK_DETAIL_BODY_BYTES,
} from '@qa-copilot/core';
import { describe, expect, it } from 'vitest';
import { rejectionResponse, validateIncomingMessage } from '../message-guard.js';

const RUNTIME = 'ext-id-123';
const fromPage = { id: RUNTIME, url: 'https://shop.test.internal/checkout' }; // content script (sayfa bağlamı)
const fromPanel = { id: RUNTIME, url: `chrome-extension://${RUNTIME}/sidepanel.html` }; // side panel / eklenti sayfası

const step = { id: 's1', timestamp: '14:20:03', action: 'click', label: 'Kuponu Uygula' };
const netErr = { id: 'n1', timestamp: '2026-12-09T11:20:07.000Z', method: 'POST', url: 'https://a.test/x', status: 500 };
const conErr = { id: 'c1', timestamp: '14:20:07', level: 'error', message: 'TypeError' };

describe('validateIncomingMessage — gönderici ve payload doğrulaması', () => {
  it('JSON kaçışlarıyla büyüyen, şema sınırlarındaki ön koşul ve adımları saklamaya izin verir', () => {
    const line = '"'.repeat(FINDING_LINE_MAX);
    const payload = {
      bundleId: 'ext-1',
      step: 3,
      selected: { screenshot: true, errors: true, steps: true, files: true },
      title: null,
      category: null,
      expected: null,
      actual: null,
      missingInformation: '"'.repeat(FINDING_REVIEW_MISSING_INFO_MAX),
      preconditions: Array(FINDING_PRECONDITIONS_MAX).fill(line),
      stepsToReproduce: Array(FINDING_STEPS_MAX).fill(line),
    };
    const message = { type: 'SAVE_FINDING_REVIEW', payload };
    expect(JSON.stringify(payload).length).toBeGreaterThan(100_000);
    expect(validateIncomingMessage(message, fromPanel, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage(message, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...message, payload: { ...payload, title: 'a'.repeat(100_001) } }, fromPanel, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...message, payload: { ...payload, stepsToReproduce: [...payload.stepsToReproduce, line] } }, fromPanel, RUNTIME).ok).toBe(false);
  });

  it('saklanan AI taslağının kendi bütçesi var: uzun taslak bulgu düzenlemelerinin kaydını reddettirmez', () => {
    const review = {
      bundleId: 'ext-1',
      step: 3,
      selected: { screenshot: true, errors: true, steps: true, files: true },
      title: null,
      category: null,
      expected: null,
      actual: null,
      missingInformation: 'm'.repeat(FINDING_REVIEW_MISSING_INFO_MAX),
    };
    const draftOf = (chars: number) => ({ title: 'Kupon', technicalEvidenceJson: 'x'.repeat(chars) });
    const message = (aiDraft: unknown) => ({ type: 'SAVE_FINDING_REVIEW', payload: { ...review, aiDraft } });
    const big = { scopeKey: 'a'.repeat(16), draft: draftOf(FINDING_REVIEW_AI_DRAFT_MAX_CHARS - 100) };
    expect(JSON.stringify(message(big).payload).length).toBeGreaterThan(100_000);
    expect(validateIncomingMessage(message(big), fromPanel, RUNTIME).ok).toBe(true);
    const tooBig = { ...big, draft: draftOf(FINDING_REVIEW_AI_DRAFT_MAX_CHARS + 1) };
    expect(validateIncomingMessage(message(tooBig), fromPanel, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage(message({ ...big, scopeKey: 'x' }), fromPanel, RUNTIME).ok).toBe(false);
  });

  it('pozitif: content script geçerli PUSH_* olaylarını gönderebilir', () => {
    expect(validateIncomingMessage({ type: 'PUSH_USER_STEP', payload: step }, fromPage, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload: netErr }, fromPage, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'PUSH_CONSOLE_ERROR', payload: conErr }, fromPage, RUNTIME).ok).toBe(true);
  });

  it('ağ ayrıntısı için oturum kimliğini ve istek başlangıç zamanını doğrular', () => {
    const payload = { ...netErr, bodyCapture: { request: 'empty', response: 'captured' }, responseBody: 'Test yanıtı' };
    const captureId = 'ed76548d-4352-4aa2-96ed-645712443f2f';
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload, captureId }, fromPage, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload }, fromPage, RUNTIME).ok).toBe(false);
    // En büyük iki gövde, JSON kaçışlarıyla uzasa da ayrıntılı kayıttan düşmez; kimliksiz olayda sınır aynı kalır
    const body = '"'.repeat(MAX_NETWORK_DETAIL_BODY_BYTES);
    const big = { ...payload, requestBody: body, responseBody: body };
    expect(JSON.stringify(big).length).toBeGreaterThan(100_000);
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload: big, captureId }, fromPage, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload: { ...netErr, requestBody: body, responseBody: body } }, fromPage, RUNTIME).ok)
      .toBe(false);
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload: { ...netErr, timestamp: '14:20:07' } }, fromPage, RUNTIME).ok)
      .toBe(false);
  });

  it('canlı ağ isteği yalnızca sınırlı HTTP çağrı alanlarını taşıyabilir', () => {
    const payload = { method: 'GET', url: 'https://a.test/stock', status: 200, timestamp: '2026-12-06T13:00:00.000Z' };
    const valid = { type: 'PUSH_NETWORK_REQUEST', payload };
    expect(validateIncomingMessage(valid, fromPage, RUNTIME).ok).toBe(true);
    for (const extra of [{ id: 'sayfadan-gelen-kimlik' }, { responsePreview: '{"example":"body"}' }, { status: 500 }]) {
      expect(validateIncomingMessage({ ...valid, payload: { ...payload, ...extra } }, fromPage, RUNTIME).ok).toBe(false);
    }
  });

  it('sayfa performans ölçümü yalnızca ham sayısal alanlarla geçer (sayfa metni taşınamaz)', () => {
    const payload = { pageId: 'page-k1-ab12', url: 'https://a.test/odeme', lcpMs: 4800, shifts: [{ startTime: 10, value: 0.02 }], interactions: [] };
    const valid = { type: 'PUSH_PAGE_VITALS', payload };
    expect(validateIncomingMessage(valid, fromPage, RUNTIME).ok).toBe(true);
    for (const extra of [{ text: 'sayfa metni' }, { lcpMs: -5 }, { pageId: 'baska-kimlik' }]) {
      expect(validateIncomingMessage({ ...valid, payload: { ...payload, ...extra } }, fromPage, RUNTIME).ok).toBe(false);
    }
  });

  it('pozitif: side panel tüm mesaj türlerini gönderebilir', () => {
    const conn = { target: 'data-center', baseUrl: 'https://jira.kurum.test' };
    for (const m of [{ type: 'START_SESSION' }, { type: 'STOP_SESSION' }, { type: 'CAPTURE_BUG_NOW' }, { type: 'GET_PENDING_BUNDLE' }, { type: 'CLEAR_PENDING_BUNDLE' }, { type: 'FOCUS_RECORDED_TAB' }, { type: 'JIRA_HAS_PAT' }, { type: 'JIRA_SET_PAT', pat: 'x' }, { type: 'JIRA_LIST_PROJECTS', conn }, { type: 'JIRA_LIST_ISSUE_TYPES', conn, projectKey: 'QA' }]) {
      expect(validateIncomingMessage(m, fromPanel, RUNTIME).ok, m.type).toBe(true);
    }
  });

  it('pozitif: eklenti sayfası sekmede açılsa bile (sender.tab dolu) panel mesajı kabul edilir', () => {
    const panelInTab = { ...fromPanel, tab: { id: 3 } } as typeof fromPanel;
    expect(validateIncomingMessage({ type: 'START_SESSION' }, panelInTab, RUNTIME).ok).toBe(true);
  });

  it('negatif: url’si olmayan veya başka eklentiye ait gönderici panel gibi davranamaz', () => {
    expect(validateIncomingMessage({ type: 'JIRA_SET_PAT', pat: 'x' }, { id: RUNTIME }, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'JIRA_SET_PAT', pat: 'x' }, { id: RUNTIME, url: 'chrome-extension://baska/x.html' }, RUNTIME).ok).toBe(false);
  });

  it('negatif: başka eklentiden/kimliksiz gönderici reddedilir', () => {
    expect(validateIncomingMessage({ type: 'START_SESSION' }, { id: 'baska-eklenti', url: 'chrome-extension://baska-eklenti/x.html' }, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'START_SESSION' }, {}, RUNTIME).ok).toBe(false);
  });

  it('negatif: sayfa bağlamı (sender.tab) PAT/Jira/oturum kontrol mesajı gönderemez', () => {
    for (const type of ['JIRA_SET_PAT', 'JIRA_HAS_PAT', 'JIRA_CLEAR_PAT', 'JIRA_SUBMIT_ISSUE', 'JIRA_LIST_PROJECTS', 'JIRA_LIST_ISSUE_TYPES', 'START_SESSION', 'STOP_SESSION', 'DISCARD_SESSION', 'CAPTURE_BUG_NOW', 'GET_SESSION_STATE', 'GET_PENDING_BUNDLE', 'CLEAR_PENDING_BUNDLE']) {
      expect(validateIncomingMessage({ type, pat: 'x' }, fromPage, RUNTIME).ok, type).toBe(false);
    }
  });

  it('negatif: şemaya uymayan veya bozuk payload reddedilir (status 600, boş id, bilinmeyen eylem)', () => {
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload: { ...netErr, status: 600 } }, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'PUSH_USER_STEP', payload: { ...step, id: '' } }, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'PUSH_USER_STEP', payload: { ...step, action: 'hack' } }, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'PUSH_USER_STEP' }, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage(null, fromPanel, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'BILINMEYEN' }, fromPanel, RUNTIME).ok).toBe(false);
  });

  it('negatif: aşırı büyük payload reddedilir', () => {
    const huge = { ...netErr, responseBody: 'x'.repeat(200_000) };
    expect(validateIncomingMessage({ type: 'PUSH_NETWORK_ERROR', payload: huge }, fromPage, RUNTIME).ok).toBe(false);
  });

  it('INCREMENT_NOISE sayısı tamsayıya ve 1..1000 aralığına sıkıştırılır; geçersiz değer 1 olur', () => {
    const count = (c: unknown) => {
      const r = validateIncomingMessage({ type: 'INCREMENT_NOISE', count: c }, fromPage, RUNTIME);
      return r.ok && r.msg.type === 'INCREMENT_NOISE' ? r.msg.count : null;
    };
    expect(count(5)).toBe(5);
    expect(count(-50)).toBe(1);
    expect(count(9_999_999)).toBe(1000);
    expect(count('abc')).toBe(1);
    expect(count(2.9)).toBe(2);
  });

  it('şema dışı fazladan alanlar ayıklanır (zod strip)', () => {
    const r = validateIncomingMessage({ type: 'PUSH_USER_STEP', payload: { ...step, evil: '<script>' } }, fromPage, RUNTIME);
    expect(r.ok && r.msg.type === 'PUSH_USER_STEP' && 'evil' in r.msg.payload).toBe(false);
  });

  it('negatif: sayfa bağlamı (content script) sekme odaklama mesajı gönderemez', () => {
    expect(validateIncomingMessage({ type: 'FOCUS_RECORDED_TAB' }, fromPage, RUNTIME).ok).toBe(false);
  });

  it('LLM oturum anahtarı ve üretim mesajları yalnızca side panelden kabul edilir; sayfa bağlamı reddedilir', () => {
    const llmMessages = [
      { type: 'LLM_HAS_KEY', target: { provider: 'openai' } },
      { type: 'LLM_SAVE_KEY', target: { provider: 'openai' }, apiKey: 'sentetik-değer' },
      { type: 'LLM_CLEAR_KEY' },
      { type: 'LLM_ABORT', requestId: 'llm-1-abc' },
    ];
    for (const m of llmMessages) {
      expect(validateIncomingMessage(m, fromPanel, RUNTIME).ok, `panel:${m.type}`).toBe(true);
      expect(validateIncomingMessage(m, fromPage, RUNTIME).ok, `page:${m.type}`).toBe(false);
    }
  });

  describe('LLM_GENERATE_DRAFT / LLM_SUMMARIZE_SESSION yükü Zod şemasından geçer', () => {
    const bundle = {
      id: 'ext-1',
      createdAt: '2026-12-05T10:00:00.000Z',
      channel: 'web',
      environment: { platform: 'web' },
      steps: [],
      networkErrors: [{ id: 'har-1', timestamp: '10:00:00', method: 'POST', url: 'https://shop.test/api/pay', status: 503 }],
      consoleErrors: [],
      files: [],
      noiseFilteredCount: 0,
    };
    const draftPayload = {
      provider: 'openai-compatible',
      endpoint: 'https://llm.example.test/v1',
      model: 'm',
      timeoutMs: 30_000,
      bundle,
      redactionOptions: {
        enableBuiltinTckn: true,
        enableBuiltinEmail: false,
        customRules: [{ name: 'Sipariş', pattern: 'SIP-\\d{6}', placeholderPrefix: 'SIPARIS' }],
      },
      tone: 'standard',
      includeScreenshots: false,
      primaryNetworkErrorId: 'har-1',
    };
    const draftMsg = (payload: unknown, extra: Record<string, unknown> = {}) => ({
      type: 'LLM_GENERATE_DRAFT',
      requestId: 'llm-1-abc',
      payload,
      ...extra,
    });

    it('geçerli taslak isteği kabul edilir ve doğrulanmış yük işleyiciye gider', () => {
      const r = validateIncomingMessage(draftMsg(draftPayload), fromPanel, RUNTIME);
      expect(r.ok).toBe(true);
      expect(r.ok && r.msg.type === 'LLM_GENERATE_DRAFT' && r.msg.payload.primaryNetworkErrorId).toBe('har-1');
      // En küçük istek (isteğe bağlı alanlar yok) de geçer
      const minimal = { provider: 'mock', bundle, tone: 'short' };
      expect(validateIncomingMessage(draftMsg(minimal), fromPanel, RUNTIME).ok).toBe(true);
    });

    it('reddedilen LLM isteğinde panel Türkçe nedeni alır; sayfa bağlamı ve diğer türler yanıt almaz', () => {
      const bad = draftMsg({ ...draftPayload, apiKey: 'x' });
      const verdict = validateIncomingMessage(bad, fromPanel, RUNTIME);
      expect(verdict.ok).toBe(false);
      const reason = verdict.ok ? '' : verdict.reason;
      expect(rejectionResponse(bad, fromPanel, RUNTIME, reason)).toEqual({ ok: false, error: 'Geçersiz AI taslak isteği.' });
      expect(rejectionResponse(bad, fromPage, RUNTIME, reason)).toBeUndefined();
      expect(rejectionResponse(bad, { id: 'baska', url: fromPanel.url }, RUNTIME, reason)).toBeUndefined();
      expect(rejectionResponse({ type: 'SAVE_PENDING_BUNDLE' }, fromPanel, RUNTIME, 'x')).toBeUndefined();
      expect(rejectionResponse(null, fromPanel, RUNTIME, 'x')).toBeUndefined();
    });

    it('negatif: sayfa bağlamı geçerli yükle de gönderemez', () => {
      expect(validateIncomingMessage(draftMsg(draftPayload), fromPage, RUNTIME).ok).toBe(false);
    });

    it('negatif: eksik, fazladan (anahtar sızdırma denemesi) veya yanlış türde alan reddedilir', () => {
      const bad: unknown[] = [
        undefined,
        {},
        { ...draftPayload, apiKey: 'x' },
        { ...draftPayload, provider: 'evil' },
        { ...draftPayload, tone: 'kaba' },
        { ...draftPayload, bundle: { id: '' } },
        { ...draftPayload, includeScreenshots: 'evet' },
        { ...draftPayload, primaryNetworkErrorId: 7 },
        { ...draftPayload, timeoutMs: -1 },
        { ...draftPayload, endpoint: 'h'.repeat(3000) },
        { ...draftPayload, redactionOptions: { customRules: [{ name: 'x' }] } },
        { ...draftPayload, redactionOptions: { enableBuiltinTckn: 'false' } },
        { ...draftPayload, redactionOptions: { gizliAyar: true } },
      ];
      for (const payload of bad) {
        expect(validateIncomingMessage(draftMsg(payload), fromPanel, RUNTIME).ok, JSON.stringify(payload)?.slice(0, 60)).toBe(false);
      }
    });

    it('negatif: istek kimliği yoksa, boşsa veya metin değilse reddedilir (iptal eşleşmesi bozulmasın)', () => {
      for (const requestId of [undefined, '', 5, 'x'.repeat(500)]) {
        expect(validateIncomingMessage(draftMsg(draftPayload, { requestId }), fromPanel, RUNTIME).ok, String(requestId).slice(0, 20)).toBe(false);
      }
    });

    it('oturum özeti: geçerli istek kabul edilir; eksik/fazladan alan ve bozuk paket reddedilir', () => {
      const summary = { provider: 'ollama', charterTitle: 'Ödeme akışı', bundles: [bundle], notes: ['3DS yavaş'] };
      const msg = (payload: unknown) => ({ type: 'LLM_SUMMARIZE_SESSION', requestId: 'llm-2-def', payload });
      expect(validateIncomingMessage(msg(summary), fromPanel, RUNTIME).ok).toBe(true);
      // Web yolu başlık uzunluğunu sınırlamıyor; eklenti de reddetmemeli
      expect(validateIncomingMessage(msg({ ...summary, charterTitle: 'ö'.repeat(800) }), fromPanel, RUNTIME).ok).toBe(true);
      expect(validateIncomingMessage(msg(summary), fromPage, RUNTIME).ok).toBe(false);
      for (const payload of [
        undefined,
        { ...summary, charterTitle: 5 },
        { ...summary, bundles: [{ id: '' }] },
        { ...summary, notes: [1] },
        { ...summary, apiKey: 'x' },
      ]) {
        expect(validateIncomingMessage(msg(payload), fromPanel, RUNTIME).ok, JSON.stringify(payload)?.slice(0, 60)).toBe(false);
      }
    });
  });

  describe('Jira, anahtar, iptal ve oturum mesajları da Zod şemasından geçer', () => {
    const conn = { target: 'cloud', baseUrl: 'https://kurum.atlassian.net', email: 'qa@kurum.test' };
    const attachment = { id: 'a1', filename: 'kanit.zip', mimeType: 'application/zip', base64Content: 'UEsDBA==', sizeBytes: 4 };
    const link = { targetIssueKey: 'PAY-1420', linkTypeName: 'Relates', direction: 'outward' };
    const submitPayload = {
      target: 'cloud',
      projectKey: 'QA',
      issueTypeName: 'Bug',
      issueBody: { fields: { summary: '[WEB] Ödeme 503' } },
      attachments: [attachment],
      issueLinks: [link],
      redactionsApplied: 2,
    };
    const valid = [
      { type: 'JIRA_TEST_CONNECTION', conn },
      { type: 'JIRA_LIST_PROJECTS', conn: { ...conn, gatewayUrl: 'http://127.0.0.1:8787' } },
      { type: 'JIRA_LIST_ISSUE_TYPES', conn, projectKey: 'QA' },
      { type: 'JIRA_FETCH_CREATEMETA', conn, projectKey: 'QA', issueTypeName: 'Bug' },
      { type: 'JIRA_SUBMIT_ISSUE', conn, payload: submitPayload },
      { type: 'JIRA_RETRY_ARTIFACTS', conn, issueKey: 'QA-12', attachments: [attachment], issueLinks: [link] },
      { type: 'JIRA_SET_PAT', pat: 'p' },
      { type: 'LLM_HAS_KEY', target: { provider: 'openai', endpoint: 'https://api.openai.com/v1' } },
      { type: 'LLM_ABORT', requestId: 'llm-1-abc' },
      { type: 'CAPTURE_SCREENSHOT' },
      { type: 'CAPTURE_SCREENSHOT', addToSession: false },
      { type: 'GET_SESSION_STATE' },
    ];

    it('geçerli mesajlar kabul edilir', () => {
      for (const m of valid) {
        const r = validateIncomingMessage(m, fromPanel, RUNTIME);
        expect(r.ok, `${m.type}: ${r.ok ? '' : r.reason}`).toBe(true);
      }
    });

    it('negatif: eksik, fazladan veya yanlış türde alan reddedilir', () => {
      const bad: unknown[] = [
        { type: 'JIRA_TEST_CONNECTION' },
        { type: 'JIRA_TEST_CONNECTION', conn: { ...conn, target: 'server' } },
        { type: 'JIRA_TEST_CONNECTION', conn: { ...conn, pat: 'sizdirma' } },
        { type: 'JIRA_TEST_CONNECTION', conn: { ...conn, baseUrl: 5 } },
        { type: 'JIRA_TEST_CONNECTION', conn, pat: 'sizdirma' },
        { type: 'JIRA_LIST_ISSUE_TYPES', conn },
        { type: 'JIRA_LIST_ISSUE_TYPES', conn, projectKey: '' },
        { type: 'JIRA_FETCH_CREATEMETA', conn, projectKey: 'QA' },
        { type: 'JIRA_SUBMIT_ISSUE', conn },
        { type: 'JIRA_SUBMIT_ISSUE', conn, payload: { ...submitPayload, redactionsApplied: -1 } },
        { type: 'JIRA_SUBMIT_ISSUE', conn, payload: { ...submitPayload, attachments: [{ id: 'a1' }] } },
        { type: 'JIRA_RETRY_ARTIFACTS', conn, issueKey: 'qa 12', attachments: [], issueLinks: [] },
        { type: 'JIRA_RETRY_ARTIFACTS', conn, issueKey: 'QA-12', attachments: [], issueLinks: [{ targetIssueKey: 'x' }] },
        { type: 'JIRA_SET_PAT' },
        { type: 'JIRA_SET_PAT', pat: '' },
        { type: 'JIRA_SET_PAT', pat: '   ' },
        { type: 'JIRA_SET_PAT', pat: 5 },
        { type: 'LLM_HAS_KEY' },
        { type: 'LLM_HAS_KEY', target: { provider: 'evil' } },
        { type: 'LLM_HAS_KEY', target: { provider: 'openai', extra: 1 } },
        { type: 'LLM_ABORT' },
        { type: 'LLM_ABORT', requestId: '' },
        { type: 'CAPTURE_SCREENSHOT', addToSession: 'evet' },
        { type: 'START_SESSION', payload: { gizli: true } },
      ];
      for (const m of bad) {
        expect(validateIncomingMessage(m, fromPanel, RUNTIME).ok, JSON.stringify(m).slice(0, 80)).toBe(false);
      }
    });

    it('reddedilen Jira ve anahtar isteğinde panel Türkçe nedeni alır; oturum mesajları yanıt almaz', () => {
      for (const m of [{ type: 'JIRA_SUBMIT_ISSUE', conn }, { type: 'JIRA_SET_PAT', pat: '' }, { type: 'LLM_HAS_KEY' }, { type: 'LLM_TEST_API_KEY', payload: { provider: 'openai' }, apiKey: ' ' }]) {
        const r = validateIncomingMessage(m, fromPanel, RUNTIME);
        expect(r.ok).toBe(false);
        const res = rejectionResponse(m, fromPanel, RUNTIME, r.ok ? '' : r.reason);
        expect(res?.ok, m.type).toBe(false);
        expect(res?.error, m.type).toMatch(/^Geçersiz /);
      }
      expect(rejectionResponse({ type: 'START_SESSION', x: 1 }, fromPanel, RUNTIME, 'x')).toBeUndefined();
    });
  });

  it('LLM_TEST_CONNECTION: yalnızca panelden ve şemaya uyan yükle kabul edilir', () => {
    const ok = { type: 'LLM_TEST_CONNECTION', payload: { provider: 'openai', endpoint: 'https://api.openai.com/v1', model: 'gpt-4o' } };
    expect(validateIncomingMessage(ok, fromPanel, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'LLM_TEST_CONNECTION', payload: { provider: 'ollama' } }, fromPanel, RUNTIME).ok).toBe(true);
    // sayfa bağlamı (content script) gönderemez
    expect(validateIncomingMessage(ok, fromPage, RUNTIME).ok).toBe(false);
    // negatif: yük yok, bilinmeyen sağlayıcı, fazladan alan (anahtar sızdırma denemesi), aşırı uzun adres, yanlış tür
    expect(validateIncomingMessage({ type: 'LLM_TEST_CONNECTION', payload: { provider: 'ollama', timeoutMs: 60_000 } }, fromPanel, RUNTIME).ok).toBe(true);
    for (const payload of [{ provider: 'openai', timeoutMs: -1 }, { provider: 'openai', timeoutMs: 1.5 }, { provider: 'openai', timeoutMs: 99_999_999 }, { provider: 'openai', timeoutMs: '5' }, undefined, {}, { provider: 'evil' }, { provider: 'openai', apiKey: 'x' }, { provider: 'openai', endpoint: 'h'.repeat(3000) }, { provider: 'openai', model: 5 }, 'openai']) {
      expect(validateIncomingMessage({ type: 'LLM_TEST_CONNECTION', payload }, fromPanel, RUNTIME).ok, JSON.stringify(payload)?.slice(0, 40)).toBe(false);
    }
  });

  it('AI aday anahtarını yalnızca panelin kanıtsız bağlantı testinde kabul eder', () => {
    const message = { type: 'LLM_TEST_API_KEY', payload: { provider: 'openai' }, apiKey: 'sentetik-değer' };
    expect(validateIncomingMessage(message, fromPanel, RUNTIME)).toEqual({ ok: true, msg: message });
    expect(validateIncomingMessage(message, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...message, apiKey: ' ' }, fromPanel, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...message, bundle: {} }, fromPanel, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...message, payload: { ...message.payload, bundle: {} } }, fromPanel, RUNTIME).ok).toBe(false);
  });

  it('çoklu ekran görüntüsü ve paket saklama mesajları yalnızca panelden ve geçerli şemayla kabul edilir', () => {
    const validBundle = {
      id: 'ext-1',
      createdAt: '2026-12-04T10:00:00.000Z',
      channel: 'web',
      environment: { platform: 'web' },
      steps: [],
      networkErrors: [],
      consoleErrors: [],
      files: [],
      noiseFilteredCount: 0,
    };

    expect(validateIncomingMessage({ type: 'CAPTURE_SCREENSHOT', addToSession: true }, fromPanel, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'GET_SESSION_SCREENSHOTS' }, fromPanel, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'REMOVE_SESSION_SCREENSHOT', id: 'shot-1' }, fromPanel, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage({ type: 'SAVE_PENDING_BUNDLE', payload: validBundle }, fromPanel, RUNTIME).ok).toBe(true);

    // Negatif: sayfa bağlamı hiçbirini gönderemez
    expect(validateIncomingMessage({ type: 'CAPTURE_SCREENSHOT' }, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'GET_SESSION_SCREENSHOTS' }, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'REMOVE_SESSION_SCREENSHOT', id: 'shot-1' }, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'SAVE_PENDING_BUNDLE', payload: validBundle }, fromPage, RUNTIME).ok).toBe(false);

    // Negatif: geçersiz kimlik veya bozuk bulgu paketi panelden gelse de reddedilir
    expect(validateIncomingMessage({ type: 'REMOVE_SESSION_SCREENSHOT', id: '   ' }, fromPanel, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ type: 'SAVE_PENDING_BUNDLE', payload: { id: '' } }, fromPanel, RUNTIME).ok).toBe(false);
  });

  it('taslak kaydı yalnızca doğrulanmış panel mesajını kabul eder', () => {
    const payload = {
      bundleId: 'ext-1', step: 3,
      selected: { screenshot: false, errors: true, steps: true, files: true },
      title: 'Başlık', category: 'functional', expected: '', actual: null,
    };
    const request = { type: 'SAVE_FINDING_REVIEW', payload };
    expect(validateIncomingMessage(request, fromPanel, RUNTIME).ok).toBe(true);
    expect(validateIncomingMessage(request, fromPage, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...request, payload: { ...payload, step: 4 } }, fromPanel, RUNTIME).ok).toBe(false);
    expect(validateIncomingMessage({ ...request, payload: { ...payload, actual: 'x'.repeat(100_000) } }, fromPanel, RUNTIME).ok).toBe(false);
  });
});
