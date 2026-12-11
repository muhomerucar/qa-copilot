import { describe, expect, it } from 'vitest';
import { createSampleEvidenceBundle } from '../sample-data.js';
import { aiScopeKey, type AiScopeContext } from '../ai-scope.js';

const ctx: AiScopeContext = { redactionOptions: { enableBuiltinTckn: true } };

describe('aiScopeKey — AI taslağının kapsam anahtarı', () => {
  const bundle = createSampleEvidenceBundle('data:image/png;base64,AAAA');

  it('aynı içerik, farklı nesne kimliği → aynı anahtar (kanıtı çıkarıp geri koymak taslağı düşürmez)', () => {
    const copy = structuredClone(bundle);
    expect(copy).not.toBe(bundle);
    expect(aiScopeKey(copy, ctx)).toBe(aiScopeKey(bundle, ctx));
  });

  it('kanıt çıkarılınca anahtar değişir', () => {
    expect(aiScopeKey({ ...bundle, steps: [] }, ctx)).not.toBe(aiScopeKey(bundle, ctx));
    expect(aiScopeKey({ ...bundle, files: [] }, ctx)).not.toBe(aiScopeKey(bundle, ctx));
  });

  it('görselde alan gizlenince (aynı kimlik, yeni içerik) anahtar değişir', () => {
    const [shot, ...others] = bundle.files;
    const blurred = { ...bundle, files: [{ ...shot!, dataUrl: 'data:image/png;base64,BBBB', blurredAreasCount: 1 }, ...others] };
    expect(aiScopeKey(blurred, ctx)).not.toBe(aiScopeKey(bundle, ctx));
  });

  it('not, ana ağ hatası ve maskeleme kuralı anahtara girer', () => {
    const base = aiScopeKey(bundle, ctx);
    expect(aiScopeKey({ ...bundle, userNote: 'yeni not' }, ctx)).not.toBe(base);
    expect(aiScopeKey(bundle, { ...ctx, primaryNetworkErrorId: 'err-1' })).not.toBe(base);
    expect(aiScopeKey(bundle, { ...ctx, redactionOptions: { enableBuiltinTckn: false } })).not.toBe(base);
  });

  it('önceki sürümde standart tonla saklanan taslağın anahtarı değişmez', () => {
    expect(aiScopeKey({ ...bundle, id: 'sabit', createdAt: 's', steps: [], networkErrors: [], consoleErrors: [], files: [] }, ctx)).toBe('b339e1e3d2905d55');
  });

  it('paket yoksa boş anahtar', () => {
    expect(aiScopeKey(null, ctx)).toBe('');
  });
});

describe('aiScopeKey — panel yeniden açılınca (maskelenmiş saklanan paket)', () => {
  it('ham paketin maskelenmiş hâli ile depodan dönen paketin maskelenmiş hâli aynı anahtarı verir', async () => {
    const { createBundleStore } = await import('../finding-store.js');
    const { redactEvidenceBundle } = await import('@qa-copilot/redaction');
    const data = new Map<string, unknown>();
    const store = createBundleStore({
      get: async (k) => data.get(k),
      set: async (k, v) => void data.set(k, structuredClone(v)),
      delete: async (k) => void data.delete(k),
    });
    const raw = {
      ...createSampleEvidenceBundle('data:image/png;base64,AAAA'),
      userNote: 'ali.veli@example.com ve 10000000146 ile denendi',
    };
    await store.save(raw);
    const restored = (await store.loadPending())!.bundle;
    expect(JSON.stringify(restored)).not.toContain('ali.veli@example.com');
    const opts = { ...ctx.redactionOptions, reportPreviouslyMasked: true };
    const before = aiScopeKey(redactEvidenceBundle(raw, opts).sanitized, { ...ctx, sourceFiles: raw.files });
    const after = aiScopeKey(redactEvidenceBundle(restored, opts).sanitized, { ...ctx, sourceFiles: restored.files });
    expect(after).toBe(before);
  });
});
