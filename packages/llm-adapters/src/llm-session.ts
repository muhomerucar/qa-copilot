import { z } from 'zod';
import { LlmUserFacingError } from './errors.js';
import { resolveLlmEndpoint, tryResolveLlmEndpoint } from './llm-url.js';
import { PROVIDER_PRESETS, type ConnectionTestResult, type LlmProviderId } from './types.js';

export const LLM_KEY_REQUIRED_CODE = 'LLM_KEY_REQUIRED' as const;
const DEFAULT_KEY_REQUIRED_MESSAGE = "Bu AI bağlantısı için Ayarlar'dan API anahtarını ekle.";

/** Ayrı anahtar isteyen bir hedefte eşleşen oturum anahtarı yoksa fırlatılır (ağa çıkılmaz). */
export class LlmKeyRequiredError extends LlmUserFacingError {
  readonly code = LLM_KEY_REQUIRED_CODE;

  constructor(message = DEFAULT_KEY_REQUIRED_MESSAGE) {
    super(message, 'config');
    this.name = 'LlmKeyRequiredError';
  }
}

export const LlmProviderIdSchema = z.enum(
  Object.keys(PROVIDER_PRESETS) as [LlmProviderId, ...LlmProviderId[]],
);

/** Hedef bağlantı şeması: sağlayıcı + isteğe bağlı ham/etkin sunucu adresi. */
export const LlmConnectionTargetSchema = z
  .object({
    provider: LlmProviderIdSchema,
    endpoint: z.string().max(2048).optional(),
  })
  .strict();
export type LlmConnectionTarget = z.infer<typeof LlmConnectionTargetSchema>;

export const LlmSessionApiKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(8192)
  .refine((value) => !/[\x00-\x1f\x7f]/.test(value));

const LlmBoundTargetSchema = z
  .object({
    provider: LlmProviderIdSchema,
    endpoint: z.string().trim().min(1).max(2048),
  })
  .strict()
  .superRefine((target, ctx) => {
    const resolved = tryResolveLlmEndpoint(target.provider, target.endpoint);
    if (!resolved || !resolved.effectiveUrl) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Geçersiz AI bağlantı hedefi.' });
      return;
    }
    if (resolved.effectiveUrl !== target.endpoint) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'AI oturum kaydı adaptörün tam etkin adresine bağlı olmalıdır.',
      });
    }
  });

/**
 * Oturum AI kimlik bilgisi Zod şeması: hedefsiz eski dizeler/nesneler geçersiz sayılır.
 * Her kayıt ait olduğu sağlayıcı ve tam etkin sunucu adresiyle birlikte saklanır.
 */
export const LlmSessionCredentialSchema = z
  .object({
    apiKey: LlmSessionApiKeySchema,
    target: LlmBoundTargetSchema,
  })
  .strict();
export type LlmSessionCredential = z.infer<typeof LlmSessionCredentialSchema>;

/** Sağlayıcı kimliği + adaptörün kullandığı tam etkin URL birleşiminden deterministik bağlantı kimliği üretir. */
export function llmConnectionKey(target: LlmConnectionTarget): string {
  const resolved = resolveLlmEndpoint(target.provider, target.endpoint);
  if (!resolved.effectiveUrl) {
    throw new Error(`${PROVIDER_PRESETS[target.provider].label} için oturum bağlantısı anahtarı yoktur.`);
  }
  return JSON.stringify([target.provider, resolved.effectiveUrl]);
}

export function tryLlmConnectionKey(target: LlmConnectionTarget): string | null {
  try {
    return llmConnectionKey(target);
  } catch {
    return null;
  }
}

export function keyRequiredConnectionResult(message = DEFAULT_KEY_REQUIRED_MESSAGE): ConnectionTestResult {
  return {
    ok: false,
    kind: 'config',
    code: LLM_KEY_REQUIRED_CODE,
    message,
    latencyMs: 0,
  };
}

/**
 * Tek oturumluk AI API anahtarı deposu: anahtar ya bağlantı testiyle ya da `save` ile (çevrimdışıyken de) yazılır.
 * - Oturum başına en fazla bir hedef kaydı tutar.
 * - Tüm okuma/yazma/temizleme işlemleri sıralıdır (`serial`); başarısız test kaydı bozmaz.
 * - Daha yeni bir aday testi veya temizleme, önceki bekleyen testin yazma yetkisini (`generation`) düşürür.
 * - Başarı ancak kayıt yazıldıktan sonra dönülür.
 */
export function createLlmSessionCredentials(
  read: () => Promise<LlmSessionCredential | null>,
  write: (credential: LlmSessionCredential | null) => Promise<void>,
) {
  let generation = 0;
  let tail = Promise.resolve();

  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation);
    tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async function forTarget(target: LlmConnectionTarget): Promise<LlmSessionCredential | null> {
    const key = tryLlmConnectionKey(target);
    if (!key) return null;
    const stored = await serial(read);
    if (!stored) return null;
    const parsed = LlmSessionCredentialSchema.safeParse(stored);
    if (!parsed.success) return null;
    return tryLlmConnectionKey(parsed.data.target) === key ? parsed.data : null;
  }

  return {
    async has(target: LlmConnectionTarget): Promise<boolean> {
      return Boolean(await forTarget(target));
    },

    /** Anahtar isteyen hedefte eşleşme yoksa ağa çıkmadan `LlmKeyRequiredError` (`LLM_KEY_REQUIRED`) fırlatır. */
    async resolveKeyFor(target: LlmConnectionTarget): Promise<string | null> {
      const matched = await forTarget(target);
      if (PROVIDER_PRESETS[target.provider].requiresApiKey) {
        if (!matched) throw new LlmKeyRequiredError();
        return matched.apiKey;
      }
      // Mock, BYO-Chat ve Ollama anahtarsız çalışır; başka bir hedefin anahtarını asla almaz.
      return matched?.apiKey ?? null;
    },

    async clear(): Promise<void> {
      generation++;
      await serial(() => write(null));
    },

    /** Anahtarı ağa çıkmadan kaydeder; yalnız bu sağlayıcı ve etkin adres için kullanılabilir. */
    async save(target: LlmConnectionTarget, candidateApiKey: string): Promise<void> {
      generation++; // süren test, sonucunu bu anahtarın üzerine yazmasın
      const apiKey = LlmSessionApiKeySchema.safeParse(candidateApiKey);
      if (!apiKey.success) throw new LlmUserFacingError('API anahtarı geçersiz. Anahtarı yeniden yapıştır.', 'config');
      const endpoint = tryResolveLlmEndpoint(target.provider, target.endpoint)?.effectiveUrl;
      if (!endpoint) throw new LlmUserFacingError('Önce geçerli bir sunucu adresi gir.', 'config');
      await serial(() => write(LlmSessionCredentialSchema.parse({ apiKey: apiKey.data, target: { provider: target.provider, endpoint } })));
    },

    async test(
      target: LlmConnectionTarget,
      verify: (apiKey: string | null) => Promise<ConnectionTestResult>,
      candidateApiKey?: string,
    ): Promise<ConnectionTestResult> {
      const requiresKey = PROVIDER_PRESETS[target.provider].requiresApiKey;

      if (candidateApiKey !== undefined) {
        const run = ++generation;
        const parsedKey = LlmSessionApiKeySchema.safeParse(candidateApiKey);
        if (!parsedKey.success) {
          return keyRequiredConnectionResult(
            requiresKey ? DEFAULT_KEY_REQUIRED_MESSAGE : 'Geçersiz AI API anahtarı.',
          );
        }

        const effectiveUrl = tryResolveLlmEndpoint(target.provider, target.endpoint)?.effectiveUrl ?? null;
        const res = await verify(parsedKey.data);
        if (!res.ok) return res;

        return serial(async () => {
          if (run !== generation) {
            return {
              ok: false,
              kind: 'config',
              message: 'AI bağlantı testi yenilendi; yeni test veya temizleme nedeniyle uygulanmadı.',
              latencyMs: res.latencyMs,
            };
          }
          if (effectiveUrl) {
            const credential = LlmSessionCredentialSchema.parse({
              apiKey: parsedKey.data,
              target: { provider: target.provider, endpoint: effectiveUrl },
            });
            await write(credential);
          }
          return res;
        });
      }

      const matched = await forTarget(target);
      if (requiresKey && !matched) {
        return keyRequiredConnectionResult();
      }
      return verify(matched?.apiKey ?? null);
    },
  };
}
