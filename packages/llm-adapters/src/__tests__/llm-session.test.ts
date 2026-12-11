import { describe, expect, it, vi } from 'vitest';
import {
  LLM_KEY_REQUIRED_CODE,
  LlmConnectionTargetSchema,
  LlmKeyRequiredError,
  LlmSessionCredentialSchema,
  createLlmProvider,
  createLlmSessionCredentials,
  llmConnectionKey,
  resolveLlmEndpoint,
  testLlmConnection,
  tryLlmConnectionKey,
  type ConnectionTestResult,
  type LlmSessionCredential,
} from '../index.js';

const dummyKey = (tag: string): string => ['dummy', 'cred', tag].join('-');
const okResult = (message = 'ok', latencyMs = 1): ConnectionTestResult => ({ ok: true, message, latencyMs });

describe('anahtarı ağa çıkmadan kaydetme', () => {
  function memory() {
    let stored: LlmSessionCredential | null = null;
    return createLlmSessionCredentials(async () => stored, async (next) => { stored = next; });
  }

  it('sağlayıcıya ulaşılamasa da anahtar saklanır; yalnız aynı sağlayıcı ve adreste kullanılır', async () => {
    const credentials = memory();
    await credentials.save({ provider: 'openai' }, `  ${dummyKey('offline')} `);
    await expect(credentials.resolveKeyFor({ provider: 'openai' })).resolves.toBe(dummyKey('offline'));
    await expect(credentials.has({ provider: 'openai', endpoint: 'https://other.example.test/v1' })).resolves.toBe(false);
    await expect(credentials.resolveKeyFor({ provider: 'anthropic' })).rejects.toBeInstanceOf(LlmKeyRequiredError);
  });

  it('boş anahtar ve eksik sunucu adresi kaydı değiştirmez', async () => {
    const credentials = memory();
    await credentials.save({ provider: 'openai' }, dummyKey('kept'));
    await expect(credentials.save({ provider: 'openai' }, '   ')).rejects.toThrow('API anahtarı geçersiz');
    await expect(credentials.save({ provider: 'azure-openai' }, dummyKey('azure'))).rejects.toThrow('sunucu adresi');
    await expect(credentials.resolveKeyFor({ provider: 'openai' })).resolves.toBe(dummyKey('kept'));
  });

  it('süren testin anahtarı, sonra kaydedilen anahtarın üzerine yazmaz', async () => {
    const credentials = memory();
    let finish = (_result: ConnectionTestResult) => {};
    const testing = credentials.test({ provider: 'openai' }, () => new Promise((resolve) => { finish = resolve; }), dummyKey('old'));
    await credentials.save({ provider: 'openai' }, dummyKey('new'));
    finish(okResult());
    await expect(testing).resolves.toMatchObject({ ok: false });
    await expect(credentials.resolveKeyFor({ provider: 'openai' })).resolves.toBe(dummyKey('new'));
  });
});

describe('LlmConnectionTargetSchema ve LlmSessionCredentialSchema', () => {
  it('geçerli hedef ve tam etkin adrese bağlı oturum kaydını kabul eder', () => {
    expect(LlmConnectionTargetSchema.parse({ provider: 'openai' })).toEqual({ provider: 'openai' });

    const cred = LlmSessionCredentialSchema.parse({
      apiKey: `  ${dummyKey('openai')}  `,
      target: {
        provider: 'openai',
        endpoint: 'https://api.openai.com/v1/chat/completions',
      },
    });
    expect(cred).toEqual({
      apiKey: dummyKey('openai'),
      target: {
        provider: 'openai',
        endpoint: 'https://api.openai.com/v1/chat/completions',
      },
    });

    const azureCred = LlmSessionCredentialSchema.parse({
      apiKey: dummyKey('azure'),
      target: {
        provider: 'azure-openai',
        endpoint: 'https://my-res.openai.azure.com?api-version=2024-10-21',
      },
    });
    expect(azureCred.target.endpoint).toBe('https://my-res.openai.azure.com?api-version=2024-10-21');
  });

  it('eski hedefsiz kayıtları ve normalize edilmemiş hedefleri reddeder', () => {
    expect(LlmSessionCredentialSchema.safeParse(dummyKey('legacy')).success).toBe(false);
    expect(LlmSessionCredentialSchema.safeParse({ apiKey: dummyKey('no-target') }).success).toBe(false);
    expect(
      LlmSessionCredentialSchema.safeParse({ apiKey: dummyKey('null-target'), target: null }).success,
    ).toBe(false);
    expect(
      LlmSessionCredentialSchema.safeParse({
        apiKey: dummyKey('incomplete'),
        target: { provider: 'openai', endpoint: 'https://api.openai.com/v1' },
      }).success,
    ).toBe(false);
    expect(
      LlmSessionCredentialSchema.safeParse({
        apiKey: dummyKey('trailing-slash'),
        target: { provider: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions/' },
      }).success,
    ).toBe(false);
    expect(
      LlmSessionCredentialSchema.safeParse({
        apiKey: dummyKey('mock'),
        target: { provider: 'mock', endpoint: 'mock://local' },
      }).success,
    ).toBe(false);
    expect(
      LlmSessionCredentialSchema.safeParse({
        apiKey: dummyKey('plain-http'),
        target: { provider: 'openai-compatible', endpoint: 'http://remote.example.test/v1/chat/completions' },
      }).success,
    ).toBe(false);
    expect(LlmConnectionTargetSchema.safeParse({ provider: 'unknown-x' }).success).toBe(false);
    expect(
      LlmConnectionTargetSchema.safeParse({ provider: 'openai', extra: true }).success,
    ).toBe(false);
  });
});

describe('Ortak adres çözümleyici ve bağlantı kimliği', () => {
  it('boş adres ile açık varsayılan adresi ve eşdeğer ek biçimlerini eşler', () => {
    expect(llmConnectionKey({ provider: 'openai' })).toBe(
      llmConnectionKey({ provider: 'openai', endpoint: '' }),
    );
    expect(llmConnectionKey({ provider: 'openai' })).toBe(
      llmConnectionKey({ provider: 'openai', endpoint: 'https://api.openai.com/v1' }),
    );
    expect(llmConnectionKey({ provider: 'openai' })).toBe(
      llmConnectionKey({ provider: 'openai', endpoint: 'https://api.openai.com/v1/' }),
    );
    expect(llmConnectionKey({ provider: 'openai' })).toBe(
      llmConnectionKey({ provider: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions' }),
    );
    expect(llmConnectionKey({ provider: 'openai' })).toBe(
      llmConnectionKey({ provider: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions/' }),
    );
    expect(llmConnectionKey({ provider: 'anthropic' })).toBe(
      llmConnectionKey({ provider: 'anthropic', endpoint: 'https://api.anthropic.com/v1/messages' }),
    );
    expect(llmConnectionKey({ provider: 'anthropic' })).toBe(
      llmConnectionKey({ provider: 'anthropic', endpoint: 'https://api.anthropic.com/v1' }),
    );
    expect(llmConnectionKey({ provider: 'gemini-api' })).toBe(
      llmConnectionKey({
        provider: 'gemini-api',
        endpoint: 'https://generativelanguage.googleapis.com/v1beta/',
      }),
    );
  });

  it('Anthropic ve Azure AI Foundry tamamlama kurallarını korur', () => {
    expect(
      resolveLlmEndpoint('azure-claude', 'https://my-res.services.ai.azure.com').effectiveUrl,
    ).toBe('https://my-res.services.ai.azure.com/anthropic/v1/messages');
    expect(
      llmConnectionKey({ provider: 'azure-claude', endpoint: 'https://my-res.services.ai.azure.com' }),
    ).toBe(
      llmConnectionKey({
        provider: 'azure-claude',
        endpoint: 'https://my-res.services.ai.azure.com/anthropic/v1/messages',
      }),
    );
    expect(
      resolveLlmEndpoint('azure-claude', 'https://proxy.example.test').effectiveUrl,
    ).toBe('https://proxy.example.test/v1/messages');
  });

  it('sağlayıcı, host, port, yol ve sorgu parametrelerini ayrıştırır', () => {
    const base = llmConnectionKey({
      provider: 'openai-compatible',
      endpoint: 'https://llm.example.test:8443/team-a/v1?tenant=alpha',
    });

    expect(
      llmConnectionKey({
        provider: 'github-models',
        endpoint: 'https://llm.example.test:8443/team-a/v1?tenant=alpha',
      }),
    ).not.toBe(base);

    expect(
      llmConnectionKey({
        provider: 'openai-compatible',
        endpoint: 'https://other.example.test:8443/team-a/v1?tenant=alpha',
      }),
    ).not.toBe(base);

    expect(
      llmConnectionKey({
        provider: 'openai-compatible',
        endpoint: 'https://llm.example.test:9443/team-a/v1?tenant=alpha',
      }),
    ).not.toBe(base);

    expect(
      llmConnectionKey({
        provider: 'openai-compatible',
        endpoint: 'https://llm.example.test:8443/team-b/v1?tenant=alpha',
      }),
    ).not.toBe(base);

    expect(
      llmConnectionKey({
        provider: 'openai-compatible',
        endpoint: 'https://llm.example.test:8443/team-a/v1?tenant=beta',
      }),
    ).not.toBe(base);

    expect(
      llmConnectionKey({
        provider: 'azure-openai',
        endpoint: 'https://my-res.openai.azure.com',
      }),
    ).toBe(
      llmConnectionKey({
        provider: 'azure-openai',
        endpoint: 'https://my-res.openai.azure.com/?api-version=2024-10-21',
      }),
    );
    expect(
      llmConnectionKey({
        provider: 'azure-openai',
        endpoint: 'https://my-res.openai.azure.com/?api-version=2025-01-01-preview',
      }),
    ).not.toBe(
      llmConnectionKey({
        provider: 'azure-openai',
        endpoint: 'https://my-res.openai.azure.com',
      }),
    );
  });

  it('loopback HTTP adreslerini kabul eder, uzak HTTP / IPv6 / kimlik bilgili adresleri reddeder', () => {
    expect(resolveLlmEndpoint('ollama', 'http://localhost:11434').effectiveUrl).toBe(
      'http://localhost:11434/chat/completions',
    );
    expect(resolveLlmEndpoint('openai-compatible', 'http://127.0.0.1:8080/v1').effectiveUrl).toBe(
      'http://127.0.0.1:8080/v1/chat/completions',
    );
    expect(tryLlmConnectionKey({ provider: 'openai-compatible', endpoint: 'http://localhost.evil.test/v1' })).toBeNull();
    expect(tryLlmConnectionKey({ provider: 'openai-compatible', endpoint: 'https://[::1]:8443/v1' })).toBeNull();
    expect(tryLlmConnectionKey({ provider: 'openai-compatible', endpoint: 'https://user:pass@llm.example.test/v1' })).toBeNull();
    expect(tryLlmConnectionKey({ provider: 'mock' })).toBeNull();
    expect(tryLlmConnectionKey({ provider: 'byo-chat' })).toBeNull();
  });

  it('sağlayıcı fabrikası aynı etkin URL ve redirect:error politikasıyla istek gönderir', async () => {
    const calls: Array<{ url: string; init?: RequestInit | undefined }> = [];
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const openaiProvider = createLlmProvider({
      providerId: 'openai-compatible',
      endpoint: 'https://llm.example.test/v1?route=qa',
      model: 'model-a',
      apiKey: dummyKey('p1'),
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    await testLlmConnection(openaiProvider);

    const azureProvider = createLlmProvider({
      providerId: 'azure-openai',
      endpoint: 'https://my-res.openai.azure.com/gateway/?tenant=qa',
      model: 'gpt-4o-mini',
      apiKey: dummyKey('p2'),
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    await testLlmConnection(azureProvider);

    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe('https://llm.example.test/v1/chat/completions?route=qa');
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(calls[1]?.url).toBe(
      'https://my-res.openai.azure.com/gateway/openai/deployments/gpt-4o-mini/chat/completions?tenant=qa&api-version=2024-10-21',
    );
    expect(calls[1]?.init?.redirect).toBe('error');
  });
});

describe('createLlmSessionCredentials', () => {
  function setupMemoryStore(initial: LlmSessionCredential | null = null) {
    let stored: LlmSessionCredential | null = initial;
    const writes: Array<LlmSessionCredential | null> = [];
    const store = createLlmSessionCredentials(
      async () => stored,
      async (next) => {
        stored = next;
        writes.push(next);
      },
    );
    return {
      store,
      getStored: () => stored,
      writes,
    };
  }

  it('eşleşen aday doğrulandıktan sonra anahtarı kaydeder ve eşdeğer adreslerde yeniden kullanır', async () => {
    const { store } = setupMemoryStore();
    const res = await store.test(
      { provider: 'openai' },
      async (apiKey): Promise<ConnectionTestResult> =>
        apiKey === dummyKey('a')
          ? okResult()
          : { ok: false, kind: 'auth', message: 'bad', latencyMs: 1 },
      dummyKey('a'),
    );
    expect(res.ok).toBe(true);
    expect(await store.has({ provider: 'openai' })).toBe(true);
    expect(await store.has({ provider: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions/' })).toBe(true);
    expect(await store.resolveKeyFor({ provider: 'openai', endpoint: 'https://api.openai.com/v1' })).toBe(dummyKey('a'));
  });

  it('farklı hedef için anahtar eşleşmediğinde LLM_KEY_REQUIRED verir ve dış çağrı yapmaz', async () => {
    const { store } = setupMemoryStore();
    await store.test({ provider: 'openai' }, async () => okResult(), dummyKey('a'));

    const mismatches = [
      { provider: 'anthropic' as const },
      { provider: 'openai-compatible' as const, endpoint: 'https://other.example.test/v1' },
      { provider: 'openai-compatible' as const, endpoint: 'https://api.openai.com:8443/v1' },
      { provider: 'openai-compatible' as const, endpoint: 'https://api.openai.com/v2' },
      { provider: 'openai' as const, endpoint: 'https://api.openai.com/v1?tenant=other' },
    ];

    const verifySpy = vi.fn(async (): Promise<ConnectionTestResult> => okResult());
    for (const target of mismatches) {
      expect(await store.has(target)).toBe(false);
      await expect(store.resolveKeyFor(target)).rejects.toMatchObject({
        name: 'LlmKeyRequiredError',
        code: LLM_KEY_REQUIRED_CODE,
      });
      const testRes = await store.test(target, verifySpy);
      expect(testRes.ok).toBe(false);
      expect(testRes.code).toBe(LLM_KEY_REQUIRED_CODE);
    }
    expect(verifySpy).not.toHaveBeenCalled();
  });

  it('mock, byo-chat ve ollama anahtarsız çalışır ve başka hedefin anahtarını devralmaz', async () => {
    const { store } = setupMemoryStore();
    await store.test({ provider: 'openai' }, async () => okResult(), dummyKey('openai'));

    await expect(store.resolveKeyFor({ provider: 'mock' })).resolves.toBeNull();
    await expect(store.resolveKeyFor({ provider: 'byo-chat' })).resolves.toBeNull();
    await expect(store.resolveKeyFor({ provider: 'ollama' })).resolves.toBeNull();

    const ollamaVerify = vi.fn(async (key: string | null): Promise<ConnectionTestResult> => {
      expect(key).toBeNull();
      return okResult();
    });
    expect((await store.test({ provider: 'ollama' }, ollamaVerify)).ok).toBe(true);
    expect(ollamaVerify).toHaveBeenCalledTimes(1);
  });

  it('başarısız B testi A kaydını korur; başarılı B testi A kaydının yerini alır', async () => {
    const { store } = setupMemoryStore();
    const targetA = { provider: 'openai' as const };
    const targetB = { provider: 'anthropic' as const };

    await store.test(targetA, async () => okResult(), dummyKey('A'));

    const failedB = await store.test(
      targetB,
      async () => ({ ok: false, kind: 'auth', message: '401', latencyMs: 5 }),
      dummyKey('B-bad'),
    );
    expect(failedB.ok).toBe(false);
    expect(await store.has(targetA)).toBe(true);
    expect(await store.resolveKeyFor(targetA)).toBe(dummyKey('A'));
    expect(await store.has(targetB)).toBe(false);

    const passedB = await store.test(targetB, async () => okResult('ok', 5), dummyKey('B-good'));
    expect(passedB.ok).toBe(true);
    expect(await store.has(targetA)).toBe(false);
    expect(await store.has(targetB)).toBe(true);
    expect(await store.resolveKeyFor(targetB)).toBe(dummyKey('B-good'));
  });

  it('gecikmiş A testi B kaydını ezemez ve temizlenmiş anahtarı geri getiremez', async () => {
    const { store, getStored } = setupMemoryStore();
    const targetA = { provider: 'openai' as const };
    const targetB = { provider: 'anthropic' as const };

    let resolveA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      resolveA = resolve;
    });

    const promiseA = store.test(
      targetA,
      async () => {
        await gateA;
        return okResult('A ok', 10);
      },
      dummyKey('A-delayed'),
    );

    const promiseB = await store.test(targetB, async () => okResult('B ok', 2), dummyKey('B-newer'));
    expect(promiseB.ok).toBe(true);
    expect(await store.resolveKeyFor(targetB)).toBe(dummyKey('B-newer'));

    resolveA();
    const resA = await promiseA;
    expect(resA.ok).toBe(false);
    expect(getStored()?.target.provider).toBe('anthropic');
    expect(await store.resolveKeyFor(targetB)).toBe(dummyKey('B-newer'));
    expect(await store.has(targetA)).toBe(false);

    // Temizleme sırasında bekleyen testin eski anahtarı geri getirememesi
    let resolveA2!: () => void;
    const gateA2 = new Promise<void>((resolve) => {
      resolveA2 = resolve;
    });
    const promiseA2 = store.test(
      targetA,
      async () => {
        await gateA2;
        return okResult('A2 ok', 5);
      },
      dummyKey('A2-delayed'),
    );
    await store.clear();
    resolveA2();
    const resA2 = await promiseA2;
    expect(resA2.ok).toBe(false);
    expect(getStored()).toBeNull();
    expect(await store.has(targetA)).toBe(false);
  });

  it('başarıyı ancak kayıt yazıldıktan sonra döner ve yazma hatasında ok:true dönmez', async () => {
    let resolved = false;
    let stored: LlmSessionCredential | null = null;
    let releaseWrite!: () => void;
    let markWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      markWriteStarted = resolve;
    });
    const delayedWriteStore = createLlmSessionCredentials(
      async () => stored,
      async (next) => {
        markWriteStarted();
        await new Promise<void>((resolve) => {
          releaseWrite = resolve;
        });
        stored = next;
      },
    );

    const testPromise = delayedWriteStore
      .test({ provider: 'openai' }, async () => okResult(), dummyKey('serial'))
      .then((res) => {
        resolved = true;
        return res;
      });

    await writeStarted;
    // Write bitmeden Promise çözülmemelidir; peşinden gelen serial okuma yazmayı bekler.
    expect(resolved).toBe(false);
    const hasPromise = delayedWriteStore.has({ provider: 'openai' });
    releaseWrite();

    const [hasAfter, res] = await Promise.all([hasPromise, testPromise]);
    expect(resolved).toBe(true);
    expect(res.ok).toBe(true);
    expect(hasAfter).toBe(true);

    const failingWriteStore = createLlmSessionCredentials(
      async () => null,
      async () => {
        throw new Error('storage quota failed');
      },
    );
    await expect(
      failingWriteStore.test({ provider: 'openai' }, async () => okResult(), dummyKey('fail-write')),
    ).rejects.toThrow('storage quota failed');
  });

  it('LlmKeyRequiredError beklenen kod ve kategori taşır', () => {
    const err = new LlmKeyRequiredError();
    expect(err.code).toBe(LLM_KEY_REQUIRED_CODE);
    expect(err.kind).toBe('config');
  });
});
