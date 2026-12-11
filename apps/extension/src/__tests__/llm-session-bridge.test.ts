import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSampleEvidenceBundle } from '@qa-copilot/ui';
import { LLM_KEY_REQUIRED_CODE } from '@qa-copilot/ui/llm-runtime';
import { createExtensionHostBridge } from '../extension-bridge.js';
import { createExtensionLlmHandler, isExtensionLlmMessage } from '../llm-handler.js';
import { rejectionResponse, validateIncomingMessage } from '../message-guard.js';

const RUNTIME_ID = 'ext-llm-session-test';
const PANEL_SENDER = { id: RUNTIME_ID, url: `chrome-extension://${RUNTIME_ID}/sidepanel.html` };
const PAGE_SENDER = { id: RUNTIME_ID, tab: { id: 12 }, url: 'https://untrusted.example.test/checkout' };
const SESSION_KEY = 'qa_copilot_llm_api_key_session_v1';

const dummyKey = (tag: string): string => ['dummy', 'ext', tag].join('-');

function createMemorySessionStorage(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  return {
    data: store,
    async get(keys?: string | string[] | Record<string, unknown> | null) {
      if (!keys) return { ...store };
      if (typeof keys === 'string') return { [keys]: store[keys] };
      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.map((k) => [k, store[k]]));
      }
      return { ...keys, ...store };
    },
    async set(items: Record<string, unknown>) {
      Object.assign(store, items);
    },
    async remove(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) delete store[k];
    },
  };
}

function wireExtensionRuntime(
  sessionStorage: ReturnType<typeof createMemorySessionStorage>,
) {
  const handler = createExtensionLlmHandler(sessionStorage, SESSION_KEY);
  vi.stubGlobal('chrome', {
    runtime: {
      id: RUNTIME_ID,
      lastError: undefined,
      getManifest: () => ({ version: '0.0.0-test' }),
      sendMessage: (rawMsg: unknown, cb: (res: unknown) => void) => {
        const serialized = JSON.parse(JSON.stringify(rawMsg));
        const verdict = validateIncomingMessage(serialized, PANEL_SENDER, RUNTIME_ID);
        if (!verdict.ok) {
          const rej = rejectionResponse(serialized, PANEL_SENDER, RUNTIME_ID, verdict.reason);
          cb(rej);
          return;
        }
        if (isExtensionLlmMessage(verdict.msg)) {
          void handler.handle(verdict.msg, cb);
        }
      },
    },
    permissions: { contains: async () => true, request: async () => true },
  });
  return { handler };
}

function openAiOk(content: unknown) {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

const DRAFT_BODY = {
  title: '[WEB] Eklenti taslak',
  findingCategory: 'functional',
  severity: 'high',
  suspectedLayer: 'backend',
  triageReasoning: 'Sunucu 500 yanıtı döndü.',
  preconditions: [],
  stepsToReproduce: ['Kuponu dene.'],
  expectedResult: '200 OK',
  actualResult: '500 Internal Server Error',
  missingInformation: [],
  evidenceRefs: [],
};

const SUMMARY_BODY = {
  charterTitle: 'Kupon testi',
  summary: 'Kapsam özeti.',
  bugsCapturedCount: 1,
  coveredAreas: ['Kupon'],
  risksAndQuestions: [],
  suggestedEdgeCases: [],
};

describe('Eklenti LLM oturum köprüsü (extension-bridge + message-guard + llm-handler)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('aynı oturumda panel yeniden açıldığında chrome.storage.session kaydını bulur; yeni oturumda yeniden doğrulama ister', async () => {
    const seenUrls: string[] = [];
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrls.push(String(input));
      const body = typeof init?.body === 'string' ? init.body : '';
      return body.includes('charterTitle') || body.includes('Keşif')
        ? openAiOk(SUMMARY_BODY)
        : openAiOk(DRAFT_BODY);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const sessionStorage = createMemorySessionStorage();
    wireExtensionRuntime(sessionStorage);

    const bridge1 = createExtensionHostBridge();
    const key = dummyKey('panel-1');
    const res = await bridge1.llm!.testConnection({ provider: 'openai' }, key);
    expect(res.ok).toBe(true);
    expect(sessionStorage.data[SESSION_KEY]).toEqual({
      apiKey: key,
      target: { provider: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions' },
    });

    // Side panel kapanıp aynı tarayıcı oturumunda yeniden açılır (yeni bridge örneği, aynı storage.session)
    const bridge2 = createExtensionHostBridge();
    await expect(bridge2.llm!.hasSessionApiKey({ provider: 'openai' })).resolves.toBe(true);
    await expect(
      bridge2.llm!.hasSessionApiKey({ provider: 'openai', endpoint: 'https://api.openai.com/v1/' }),
    ).resolves.toBe(true);

    const draft = await bridge2.llm!.generateDraft({
      provider: 'openai',
      endpoint: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4.1',
      bundle: createSampleEvidenceBundle(),
      tone: 'technical',
    });
    expect(draft.usedFallback).toBe(false);
    expect(seenUrls).toHaveLength(2);

    // Tarayıcı oturumu yeniden başlar (boş chrome.storage.session) -> yeniden doğrulama gerekir
    const freshStorage = createMemorySessionStorage();
    wireExtensionRuntime(freshStorage);
    const bridge3 = createExtensionHostBridge();
    await expect(bridge3.llm!.hasSessionApiKey({ provider: 'openai' })).resolves.toBe(false);
    await expect(
      bridge3.llm!.generateDraft({
        provider: 'openai',
        bundle: createSampleEvidenceBundle(),
        tone: 'standard',
      }),
    ).rejects.toMatchObject({ code: LLM_KEY_REQUIRED_CODE });
    expect(seenUrls).toHaveLength(2);
  });

  it('eski hedefsiz kayıtları yoksayar ve sağlayıcıya istek atmaz', async () => {
    const fetchSpy = vi.fn(async () => openAiOk(DRAFT_BODY));
    vi.stubGlobal('fetch', fetchSpy);
    const bundle = createSampleEvidenceBundle();

    const legacyPayloads: unknown[] = [
      dummyKey('legacy-raw-string'),
      { apiKey: dummyKey('no-target') },
      { apiKey: dummyKey('incomplete-target'), target: { provider: 'openai', endpoint: 'https://api.openai.com/v1' } },
    ];

    for (const legacy of legacyPayloads) {
      const storage = createMemorySessionStorage({ [SESSION_KEY]: legacy });
      wireExtensionRuntime(storage);
      const bridge = createExtensionHostBridge();
      const target = { provider: 'openai' as const };

      await expect(bridge.llm!.hasSessionApiKey(target)).resolves.toBe(false);
      const testRes = await bridge.llm!.testConnection(target);
      expect(testRes.ok).toBe(false);
      expect(testRes.code).toBe(LLM_KEY_REQUIRED_CODE);
      await expect(
        bridge.llm!.generateDraft({ ...target, bundle, tone: 'standard' }),
      ).rejects.toMatchObject({ code: LLM_KEY_REQUIRED_CODE });
      await expect(
        bridge.llm!.summarizeSession({ ...target, charterTitle: 'Test', bundles: [bundle] }),
      ).rejects.toMatchObject({ code: LLM_KEY_REQUIRED_CODE });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('farklı host, port, yol, sorgu veya sağlayıcı için 0 dış istekle LLM_KEY_REQUIRED döner', async () => {
    const fetchSpy = vi.fn(async () => openAiOk(DRAFT_BODY));
    vi.stubGlobal('fetch', fetchSpy);
    const storage = createMemorySessionStorage();
    wireExtensionRuntime(storage);
    const bridge = createExtensionHostBridge();
    const bundle = createSampleEvidenceBundle();

    await bridge.llm!.testConnection(
      { provider: 'openai-compatible', endpoint: 'https://llm.example.test:8443/v1?env=qa', model: 'm1' },
      dummyKey('target-a'),
    );
    fetchSpy.mockClear();

    const wrongTargets = [
      { provider: 'anthropic' as const, endpoint: 'https://api.anthropic.com' },
      { provider: 'openai-compatible' as const, endpoint: 'https://evil.example.test:8443/v1?env=qa' },
      { provider: 'openai-compatible' as const, endpoint: 'https://llm.example.test:9443/v1?env=qa' },
      { provider: 'openai-compatible' as const, endpoint: 'https://llm.example.test:8443/v2?env=qa' },
      { provider: 'openai-compatible' as const, endpoint: 'https://llm.example.test:8443/v1?env=prod' },
    ];

    for (const target of wrongTargets) {
      expect((await bridge.llm!.testConnection(target)).code).toBe(LLM_KEY_REQUIRED_CODE);
      await expect(bridge.llm!.generateDraft({ ...target, bundle, tone: 'standard' })).rejects.toMatchObject({
        code: LLM_KEY_REQUIRED_CODE,
      });
      await expect(
        bridge.llm!.summarizeSession({ ...target, charterTitle: 'X', bundles: [bundle] }),
      ).rejects.toMatchObject({ code: LLM_KEY_REQUIRED_CODE });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('güvenilmeyen sayfa mesajları ve kaldırılmış LLM_SET_KEY mesajı engellenir; ağ isteği yapılmaz', async () => {
    const fetchSpy = vi.fn(async () => openAiOk(DRAFT_BODY));
    vi.stubGlobal('fetch', fetchSpy);

    const untrustedMessages = [
      { type: 'LLM_HAS_KEY', target: { provider: 'openai' } },
      { type: 'LLM_SET_KEY', apiKey: dummyKey('smuggled') },
      { type: 'LLM_CLEAR_KEY' },
      { type: 'LLM_TEST_API_KEY', payload: { provider: 'openai' }, apiKey: dummyKey('smuggled') },
      { type: 'LLM_SAVE_KEY', target: { provider: 'openai' }, apiKey: dummyKey('smuggled') },
      { type: 'LLM_TEST_CONNECTION', payload: { provider: 'openai' } },
    ];

    for (const msg of untrustedMessages) {
      expect(validateIncomingMessage(msg, PAGE_SENDER, RUNTIME_ID).ok).toBe(false);
      expect(rejectionResponse(msg, PAGE_SENDER, RUNTIME_ID, 'rejected')).toBeUndefined();
    }
    expect(validateIncomingMessage({ type: 'LLM_SET_KEY', apiKey: dummyKey('legacy') }, PANEL_SENDER, RUNTIME_ID).ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('başarısız B testi A kaydını korur ve gecikmiş A testi B kaydını ezemez', async () => {
    let releaseDelayedA!: () => void;
    const delayedAGate = new Promise<void>((resolve) => {
      releaseDelayedA = resolve;
    });
    let delayOpenAi = false;

    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.includes('anthropic')) {
        if (headers.get('x-api-key') === dummyKey('B-bad')) {
          return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
        }
        return new Response(JSON.stringify({ content: [{ text: '{}' }] }), { status: 200 });
      }
      if (delayOpenAi) await delayedAGate;
      return openAiOk(DRAFT_BODY);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const storage = createMemorySessionStorage();
    wireExtensionRuntime(storage);
    const bridge = createExtensionHostBridge();

    expect((await bridge.llm!.testConnection({ provider: 'openai' }, dummyKey('A1'))).ok).toBe(true);
    expect((await bridge.llm!.testConnection({ provider: 'anthropic' }, dummyKey('B-bad'))).ok).toBe(false);
    await expect(bridge.llm!.hasSessionApiKey({ provider: 'openai' })).resolves.toBe(true);

    delayOpenAi = true;
    const delayedA = bridge.llm!.testConnection({ provider: 'openai' }, dummyKey('A-delayed'));
    const passB = await bridge.llm!.testConnection({ provider: 'anthropic' }, dummyKey('B-good'));
    expect(passB.ok).toBe(true);

    releaseDelayedA();
    const delayedRes = await delayedA;
    expect(delayedRes.ok).toBe(false);
    await expect(bridge.llm!.hasSessionApiKey({ provider: 'anthropic' })).resolves.toBe(true);
    await expect(bridge.llm!.hasSessionApiKey({ provider: 'openai' })).resolves.toBe(false);
  });

  it('Mock, BYO-Chat ve Ollama anahtarsız çalışır; yazma hatasında ok:true dönmez', async () => {
    const authHeaders: Array<string | null> = [];
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      authHeaders.push(new Headers(init?.headers).get('Authorization'));
      return openAiOk(DRAFT_BODY);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const storage = createMemorySessionStorage();
    wireExtensionRuntime(storage);
    const bridge = createExtensionHostBridge();
    const bundle = createSampleEvidenceBundle();

    await bridge.llm!.testConnection({ provider: 'openai' }, dummyKey('cloud-secret'));
    fetchSpy.mockClear();
    authHeaders.length = 0;

    expect((await bridge.llm!.generateDraft({ provider: 'mock', bundle, tone: 'standard' })).providerId).toBe('mock');
    expect((await bridge.llm!.testConnection({ provider: 'byo-chat' })).ok).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    const ollamaDraft = await bridge.llm!.generateDraft({
      provider: 'ollama',
      endpoint: 'http://localhost:11434',
      model: 'llama3.2',
      bundle,
      tone: 'standard',
    });
    expect(ollamaDraft.usedFallback).toBe(false);
    expect(authHeaders).toEqual([null]);

    // Yazma hatasında testConnection ok:true dönemez
    const failingStorage = createMemorySessionStorage();
    failingStorage.set = async () => {
      throw new Error('session storage quota exceeded');
    };
    wireExtensionRuntime(failingStorage);
    const failingBridge = createExtensionHostBridge();
    await expect(
      failingBridge.llm!.testConnection({ provider: 'openai' }, dummyKey('will-fail-write')),
    ).rejects.toThrow('session storage quota exceeded');
  });
});
